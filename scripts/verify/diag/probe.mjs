import fs from "node:fs";
import { syncBuiltinESMExports, registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { loadavg } from "node:os";
import { execFileSync } from "node:child_process";

const [repositoryArg, outArg, selection = "all", throttleArg = "1"] = process.argv.slice(2);
const repository = resolve(repositoryArg);
const out = resolve(outArg);
const throttle = Number(throttleArg);
const originalScenes = pathToFileURL(join(repository, "scripts/verify/scenes.mjs")).href;
const probeScenes = new URL("./scenes-probe.mjs", import.meta.url).href;
const screensUrl = pathToFileURL(join(repository, "scripts/verify/screens.mjs")).href;
fs.mkdirSync(out, { recursive: true });
const fd = fs.openSync(join(out, "events.jsonl"), "w", 0o600);
const start = performance.now();
let scope = {};
let serial = 0;
let item = null;
let sceneItem = null;
let plan = [];
let cursor = 0;
let databaseStage = "snapshot";
let browserContexts = 0;
let activeContexts = 0;
let maxContexts = 0;
let pidList = [];
const safeError = problem => String(problem?.message ?? problem).split("\n")[0]
  .replace(/(?:postgres(?:ql)?|prisma\+postgres):\/\/[^\s]+/gi, "<db-url>")
  .replace(/https?:\/\/[^\s?]+\?[^\s]*/g, "<url-with-query>");
function write(event, props = {}, meta = scope) {
  fs.writeSync(fd, JSON.stringify({ at: new Date().toISOString(), elapsed_ms: Math.round(performance.now()-start), event, ...meta, ...props })+"\n");
  fs.fsyncSync(fd);
}
function begin(category, props = {}) {
  const span = { id: ++serial, started: performance.now(), category, meta: { ...scope }, props };
  write("begin", { id: span.id, category, ...props }, span.meta);
  return span;
}
function end(span, error, props = {}) {
  if (!span) return;
  write("end", { id: span.id, category: span.category, duration_ms: Math.round(performance.now()-span.started), ...span.props, ...(error ? { error: safeError(error) } : {}), ...props }, span.meta);
}
async function measure(category, f, props = {}) {
  const span = begin(category, props);
  try {
    const result = await f();
    end(span);
    return result;
  } catch (problem) {
    end(span, problem);
    throw problem;
  }
}
const requestInfo = request => {
  let pathname;
  try {
    const u = new URL(request.url());
    pathname = ["http:", "https:"].includes(u.protocol) ? u.pathname : u.protocol;
  } catch { pathname = "unknown"; }
  return { pathname, resourceType: request.resourceType() };
};
function closeItem(error) {
  if (item) end(item, error);
  item = null;
}
const probe = {
  begin, end, requestInfo,
  event: (name, props) => write(name, props),
  setStep(step, action) { scope = { ...scope, step, action }; },
  sceneBegin(scene) {
    scope = { ...plan[cursor]?.meta, route: scene.route, scene: scene.name };
    databaseStage = "setup";
    sceneItem = begin("scene");
  },
  sceneEnd(problem) {
    end(sceneItem, problem);
    sceneItem = null;
    databaseStage = "between";
  },
  async failureEvidence(context, path) {
    // Keep additional diagnostic browsing outside the two full captures.
    if (!selection.startsWith("scene:") || !context?.pages().length) return;
    const page = context.pages()[0];
    const prefix = path.replace(/\.png$/, ".failure");
    try {
      await page.screenshot({ path: prefix+".png", fullPage:true, timeout: 5000, animations:"disabled" });
    } catch (error) { write("failure_evidence_error", { type: "screenshot", error: safeError(error) }); }
    try {
      const snapshot = await page.locator("body").ariaSnapshot({ timeout: 5000 });
      fs.writeFileSync(prefix+".aria.txt", snapshot, { mode: 0o600 });
    } catch (error) { write("failure_evidence_error", { type: "aria", error: safeError(error) }); }
  }
};
globalThis.__screenDiag = probe;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === screensUrl && specifier === "./scenes.mjs") {
      return { url: probeScenes, shortCircuit: true };
    }
    if (context.parentURL === probeScenes) {
      return nextResolve(specifier, { ...context, parentURL: originalScenes });
    }
    return nextResolve(specifier, context);
  }
});

// Scope-only directory enumeration for isolated experiments. The normal capture loop is unchanged.
const originalReaddir = fs.readdirSync;
fs.readdirSync = function(directory, ...args) {
  if (selection.startsWith("scene:") && String(directory) === join(repository, "src/app")) return [];
  const entries = originalReaddir.call(this, directory, ...args);
  if (String(directory) !== join(repository, "tests/screens")) return entries;
  if (selection.startsWith("scene:")) return entries.filter(name => name === selection.slice(6)+".json");
  if (selection === "base") return entries.filter(name => !String(name).startsWith("pipeline-picker-"));
  return entries;
};
syncBuiltinESMExports();

const { capture, pageRoutes, WIDTHS } = await import(screensUrl);
const { readScenes } = await import(probeScenes);
const { routes } = pageRoutes(join(repository, "src", "app"));
const { scenes } = readScenes(repository);
for (let round=1; round<=2; round++) {
  for (const width of WIDTHS) {
    for (const signedIn of [true,false]) {
      const list = routes.filter(route => route.signedIn === signedIn);
      if (list.length) plan.push({ meta: { round, width, signedIn, scene:null, route:null, step:null, action:null } });
      for (const scene of scenes.filter(scene => scene.signedIn === signedIn)) {
        plan.push({ meta: { round, width, signedIn, scene:scene.name, route:scene.route, step:null, action:null } });
      }
    }
  }
}
write("configuration", { repository, selection, throttle, routes: routes.length, scenes: scenes.map(s=>s.name), contexts:plan.length, widths:WIDTHS, repeat:2 });
const { pointerFile, runFiles, readJson } = await import(pathToFileURL(join(repository,"scripts/verify/run-files.mjs")).href);
const pointer = readJson(pointerFile(repository));
const state = readJson(runFiles(pointer.runId).state);
pidList = [state.app?.pid, state.database?.pid].filter(Boolean);
let lastCpu = process.cpuUsage(), lastCpuTime = performance.now();
function resourceSample() {
  const elapsed = performance.now()-lastCpuTime;
  const current = process.cpuUsage();
  const cpuPercent = ((current.user-lastCpu.user+current.system-lastCpu.system)/1000)/elapsed*100;
  lastCpu = current;
  lastCpuTime = performance.now();
  let children = [];
  try {
    children = execFileSync("ps", ["-o","pid=,rss=,%cpu=","-p",pidList.join(",")],{ encoding:"utf8", timeout:1000 })
      .trim().split("\n").filter(Boolean).map(line=>{
        const [pid,rss,cpu] = line.trim().split(/\s+/).map(Number);
        return { role:pid===state.app.pid?"app":"database", pid, rss_kib:rss, cpu_percent:cpu };
      });
  } catch {}
  write("resource", { rss_bytes:process.memoryUsage().rss, node_cpu_percent:Math.round(cpuPercent*100)/100, load:loadavg(), children, browserContexts, activeContexts, maxContexts });
}
const ticker = setInterval(resourceSample, 5000);
ticker.unref();
process.on("SIGTERM", () => write("signal_received", { signal:"SIGTERM" }));
process.on("exit", code => write("process_exit", { code, activeContexts }));

const { chromium } = await import(pathToFileURL(join(repository,"node_modules/playwright-core/index.mjs")).href);
const originalLaunch = chromium.launch.bind(chromium);
function wrapMethod(object, method, category, before, after) {
  const original = object[method].bind(object);
  object[method] = async (...args) => {
    before?.(...args);
    try {
      const result = await measure(category, () => original(...args));
      after?.(null, result);
      return result;
    } catch (error) {
      after?.(error);
      throw error;
    }
  };
}
const locators = new WeakSet();
function wrapLocator(locator) {
  if (locators.has(locator)) return locator;
  locators.add(locator);
  const nth=locator.nth.bind(locator);
  locator.nth=(...args)=>wrapLocator(nth(...args));
  for (const method of ["click","fill","press","hover","waitFor"]) wrapMethod(locator, method, "action");
  wrapMethod(locator,"screenshot","screenshot",null,error=>{ if (!scope.scene) closeItem(error); });
  return locator;
}
function wrapPage(page) {
  page.on("crash",()=>write("page_crash"));
  for (const method of ["getByRole","getByLabel","getByText","locator"]) {
    const original = page[method].bind(page);
    page[method]=(...args)=>wrapLocator(original(...args));
  }
  wrapMethod(page.keyboard,"press","action");
  wrapMethod(page,"goto","goto",url=>{
    if (!scope.scene) {
      closeItem();
      scope = { ...scope, route:new URL(url).pathname };
      item = begin("page");
    }
  }, error=>{if (error && !scope.scene) closeItem(error);});
  wrapMethod(page,"evaluate","fonts",null,error=>{if (error && !scope.scene) closeItem(error);});
  wrapMethod(page,"screenshot","screenshot",null,error=>{if (!scope.scene) closeItem(error);});
  return page;
}
chromium.launch = async (...args) => {
  const browser = await measure("browserLaunch",()=>originalLaunch(...args));
  browser.on("disconnected",()=>write("browser_disconnected", { activeContexts }));
  const create = browser.newContext.bind(browser);
  browser.newContext = async options => {
    scope = { ...plan[cursor++]?.meta };
    const context = await measure("newContext",()=>create(options));
    browserContexts++;
    activeContexts++;
    maxContexts=Math.max(maxContexts,activeContexts);
    const originalNewPage = context.newPage.bind(context);
    context.newPage = async (...args) => {
      const page = await measure("newPage",()=>originalNewPage(...args));
      if (throttle !== 1) await measure("cpuThrottle",async()=>{
        const cdp=await context.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate",{rate:throttle});
      });
      return wrapPage(page);
    };
    wrapMethod(context,"route","contextSetup");
    wrapMethod(context.clock,"setFixedTime","contextSetup");
    wrapMethod(context,"close","contextClose",null,()=>{activeContexts--;});
    return context;
  };
  wrapMethod(browser,"close","browserClose");
  return browser;
};
const { createRequire } = await import("node:module");
const req = createRequire(join(repository,"package.json"));
const pg = req("pg");
const originalConnect = pg.Client.prototype.connect;
pg.Client.prototype.connect = function(...args) {
  return measure("dbConnect",()=>originalConnect.apply(this,args));
};
const originalQuery = pg.Client.prototype.query;
pg.Client.prototype.query = function(sql,...args) {
  const normalized = typeof sql === "string" ? sql.trim().toUpperCase() : "";
  let category = "setup";
  let statement = normalized.split(/\s+/)[0];
  if (normalized === "BEGIN") databaseStage = "restore";
  if (databaseStage === "restore") category="restore";
  else if (databaseStage === "snapshot" || normalized.startsWith("DROP SCHEMA")) category="snapshot";
  else if (!scope.scene) category="snapshot";
  return measure(category,()=>originalQuery.call(this,sql,...args),{ statement });
};
const originalEnd = pg.Client.prototype.end;
pg.Client.prototype.end = function(...args) {
  return measure("dbClose",()=>originalEnd.apply(this,args));
};
let status=0;
const captureSpan=begin("capture");
try {
  const result = await capture({repository,out,repeat:2});
  end(captureSpan);
  write("result",result);
  console.log(JSON.stringify(result));
} catch (error) {
  end(captureSpan,error);
  write("capture_error",{error:safeError(error)});
  fs.writeFileSync(join(out,"manifest.json"),JSON.stringify({error:safeError(error)})+"\n");
  console.error(safeError(error));
  status=1;
}
clearInterval(ticker);
process.exitCode=status;
