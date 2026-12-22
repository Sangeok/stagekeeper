import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { validateTestDatabaseUrl } from "../lib/test-database.mjs";

export const SCENES_DIR = "tests/screens";
export const SNAPSHOT_SCHEMA = "screens_snapshot";
const FILE = /^([a-z0-9][a-z0-9-]*)\.json$/;
const ROLE = /^[a-z]+$/;
const SCENE_KEYS = new Set(["route", "signedIn", "setup", "undo", "steps", "shot"]);
const TARGET_KEYS = new Set(["role", "name", "label", "text", "nth"]);
const ACTIONS = ["click", "fill", "press", "hover", "wait"];
const MAX_STEPS = 20;
const STEP_TIMEOUT = 15_000;
const QUIET_MS = 500;

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;

export const sceneRoute = name => `scene:${name}`;
export const sceneShotName = (name, width) => `scene-${name}.${width}`;

function unknownKeys(value, allowed, where) {
  const extra = Object.keys(value).filter(key => !allowed.has(key));
  if (extra.length) throw new Error(`${where} has unknown keys: ${extra.join(", ")}`);
}

export function parseTarget(value, where) {
  if (!isObject(value)) throw new Error(`${where} must be an object with role and name, label, or text`);
  unknownKeys(value, TARGET_KEYS, where);
  const forms = [value.role !== undefined || value.name !== undefined, value.label !== undefined, value.text !== undefined].filter(Boolean).length;
  if (forms !== 1) throw new Error(`${where} needs exactly one of role and name, label, or text`);
  if (value.nth !== undefined && !(Number.isInteger(value.nth) && value.nth >= 0)) throw new Error(`${where}.nth must be a whole number from 0`);
  const nth = value.nth === undefined ? {} : { nth: value.nth };
  if (value.role !== undefined || value.name !== undefined) {
    if (typeof value.role !== "string" || !ROLE.test(value.role)) throw new Error(`${where}.role must be an ARIA role such as "button"`);
    if (!isText(value.name)) throw new Error(`${where}.name must be the accessible name`);
    return { role: value.role, name: value.name, ...nth };
  }
  if (value.label !== undefined) {
    if (!isText(value.label)) throw new Error(`${where}.label must be text`);
    return { label: value.label, ...nth };
  }
  if (!isText(value.text)) throw new Error(`${where}.text must be text`);
  return { text: value.text, ...nth };
}

function parseStep(value, index) {
  const where = `steps[${index}]`;
  if (!isObject(value)) throw new Error(`${where} must be an object`);
  const actions = ACTIONS.filter(action => value[action] !== undefined);
  if (actions.length !== 1) throw new Error(`${where} needs exactly one of ${ACTIONS.join(", ")}`);
  const [action] = actions;
  const allowed = new Set([action, ...(action === "fill" ? ["value"] : action === "press" ? ["on"] : [])]);
  unknownKeys(value, allowed, where);
  if (action === "press") {
    if (!isText(value.press)) throw new Error(`${where}.press must be a key such as "Enter"`);
    return value.on === undefined ? { press: value.press } : { press: value.press, on: parseTarget(value.on, `${where}.on`) };
  }
  const target = parseTarget(value[action], `${where}.${action}`);
  if (action === "fill") {
    if (typeof value.value !== "string") throw new Error(`${where}.value must be the text to type`);
    return { fill: target, value: value.value };
  }
  return { [action]: target };
}

export function parseScene(value) {
  if (!isObject(value)) throw new Error("a scene must be a JSON object");
  unknownKeys(value, SCENE_KEYS, "the scene");
  if (typeof value.route !== "string" || !value.route.startsWith("/") || value.route.startsWith("//")) {
    throw new Error("route must be a path on the app, starting with one slash");
  }
  if (value.signedIn !== undefined && typeof value.signedIn !== "boolean") throw new Error("signedIn must be true or false");
  for (const key of ["setup", "undo"]) {
    if (value[key] !== undefined && !isText(value[key])) throw new Error(`${key} must be SQL text`);
  }
  const steps = value.steps ?? [];
  if (!Array.isArray(steps) || steps.length > MAX_STEPS) throw new Error(`steps must be a list of at most ${MAX_STEPS} steps`);
  return {
    route: value.route,
    signedIn: value.signedIn ?? true,
    ...(value.setup ? { setup: value.setup } : {}),
    ...(value.undo ? { undo: value.undo } : {}),
    steps: steps.map(parseStep),
    ...(value.shot === undefined ? {} : { shot: parseTarget(value.shot, "shot") }),
  };
}

function describeTarget(target) {
  const named = target.role ? `${target.role} ${JSON.stringify(target.name)}`
    : target.label ? `the field labeled ${JSON.stringify(target.label)}`
      : `the text ${JSON.stringify(target.text)}`;
  return target.nth === undefined ? named : `${named} (match ${target.nth + 1})`;
}

function describeStep(step) {
  if (step.press !== undefined) return `press ${JSON.stringify(step.press)}${step.on ? ` on ${describeTarget(step.on)}` : ""}`;
  if (step.fill) return `type ${JSON.stringify(step.value)} into ${describeTarget(step.fill)}`;
  if (step.hover) return `hover over ${describeTarget(step.hover)}`;
  if (step.wait) return `wait for ${describeTarget(step.wait)}`;
  return `click ${describeTarget(step.click)}`;
}

export const describeScene = ({ name, signedIn, route, steps }) => ({ name, signedIn, route, steps: steps.map(describeStep) });

export function readScenes(repository) {
  const dir = join(repository, SCENES_DIR);
  const scenes = [];
  const invalid = [];
  if (!existsSync(dir)) return { scenes, invalid };
  for (const file of readdirSync(dir).filter(entry => entry.endsWith(".json")).sort()) {
    const name = FILE.exec(file)?.[1];
    if (!name) {
      invalid.push({ name: file.slice(0, -5).toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "unnamed", reason: `${SCENES_DIR}/${file}: scene file names use lowercase letters, digits and dashes` });
      continue;
    }
    try {
      scenes.push({ name, ...parseScene(JSON.parse(readFileSync(join(dir, file), "utf8"))) });
    } catch (error) {
      invalid.push({ name, reason: `${SCENES_DIR}/${file}: ${String(error?.message ?? error).split("\n")[0]}` });
    }
  }
  return { scenes, invalid };
}

export function locate(page, target) {
  const locator = target.role ? page.getByRole(target.role, { name: target.name, exact: true })
    : target.label ? page.getByLabel(target.label, { exact: true })
      : page.getByText(target.text, { exact: true });
  return target.nth === undefined ? locator : locator.nth(target.nth);
}

export function trackRequests(page, { idleMs = QUIET_MS, timeoutMs = STEP_TIMEOUT } = {}) {
  const open = new Set();
  let last = Date.now();
  let lastRequest = null;
  const opened = request => {
    open.add(request); last = Date.now();
    lastRequest = globalThis.__screenDiag.requestInfo(request);
    globalThis.__screenDiag.event("request_opened", { ...lastRequest, openRequests: open.size });
  };
  const closed = request => { open.delete(request); last = Date.now(); };
  page.on("request", opened);
  page.on("requestfinished", closed);
  page.on("requestfailed", closed);
  const stop = () => {
    page.off("request", opened);
    page.off("requestfinished", closed);
    page.off("requestfailed", closed);
  };
  return {
    async settle() {
      const measurement = globalThis.__screenDiag.begin("settle", { lastRequest, openRequests: open.size });
      let error;
      try {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (open.size === 0 && Date.now() - last >= idleMs) return;
          await page.waitForTimeout(100);
        }
        throw new Error(`the page kept loading for ${timeoutMs / 1000} s after a step`);
      } catch (problem) {
        error = problem;
        throw problem;
      } finally {
        globalThis.__screenDiag.end(measurement, error, { lastRequest, openRequests: open.size, pending: [...open].map(globalThis.__screenDiag.requestInfo) });
        stop();
      }
    },
    stop,
  };
}

export async function runStep(page, step) {
  const options = { timeout: STEP_TIMEOUT };
  const requests = trackRequests(page);
  try {
    if (step.click) await locate(page, step.click).click(options);
    else if (step.fill) await locate(page, step.fill).fill(step.value, options);
    else if (step.press) await (step.on ? locate(page, step.on).press(step.press, options) : page.keyboard.press(step.press));
    else if (step.hover) await locate(page, step.hover).hover(options);
    else if (step.wait) await locate(page, step.wait).waitFor({ state: "visible", ...options });
  } catch (error) {
    requests.stop();
    throw error;
  }
  await requests.settle();
}

const identifier = name => `"${name.replaceAll('"', '""')}"`;

export function snapshotStatements(tables) {
  return [
    `DROP SCHEMA IF EXISTS ${SNAPSHOT_SCHEMA} CASCADE`,
    `CREATE SCHEMA ${SNAPSHOT_SCHEMA}`,
    ...tables.map(table => `CREATE TABLE ${SNAPSHOT_SCHEMA}.${identifier(table)} AS TABLE public.${identifier(table)}`),
  ];
}

export function restoreStatements(tables) {
  if (tables.length === 0) return [];
  return [
    "BEGIN",
    "SET LOCAL session_replication_role = replica",
    `TRUNCATE ${tables.map(table => `public.${identifier(table)}`).join(", ")}`,
    ...tables.map(table => `INSERT INTO public.${identifier(table)} SELECT * FROM ${SNAPSHOT_SCHEMA}.${identifier(table)}`),
    "COMMIT",
  ];
}

export async function sceneDatabase(url) {
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: validateTestDatabaseUrl(url) });
  await client.connect();
  try {
    const { rows } = await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename");
    const tables = rows.map(row => row.tablename);
    for (const statement of snapshotStatements(tables)) await client.query(statement);
    return {
      run: sql => client.query(sql),
      async restore() {
        try {
          for (const statement of restoreStatements(tables)) await client.query(statement);
        } catch (error) {
          await client.query("ROLLBACK").catch(() => {});
          throw new Error(`restoring the demo data after a scene failed: ${String(error?.message ?? error).split("\n")[0]}`);
        }
      },
      async close() {
        await client.query(`DROP SCHEMA IF EXISTS ${SNAPSHOT_SCHEMA} CASCADE`).catch(() => {});
        await client.end();
      },
    };
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
}

const firstLine = problem => String(problem?.message ?? problem).split("\n")[0];

export async function captureScene({ newContext, baseUrl, scene, path, database }) {
  globalThis.__screenDiag.sceneBegin(scene);
  let problem = null;
  let context = null;
  try {
    if (scene.setup) await database.run(scene.setup);
    context = await newContext();
    const page = await context.newPage();
    await page.goto(new URL(scene.route, baseUrl).href, { waitUntil: "networkidle", timeout: 60_000 });
    for (const [index, step] of scene.steps.entries()) {
      globalThis.__screenDiag.setStep(index + 1, Object.keys(step)[0]);
      await runStep(page, step);
    }
    globalThis.__screenDiag.setStep(null, null);
    await page.evaluate(async () => { await document.fonts.ready; });
    if (scene.shot) await locate(page, scene.shot).screenshot({ path, animations: "disabled", timeout: STEP_TIMEOUT });
    else await page.screenshot({ path, fullPage: true, animations: "disabled" });
  } catch (error) {
    problem = firstLine(error);
    globalThis.__screenDiag.event("scene_error", { error: problem });
    await globalThis.__screenDiag.failureEvidence(context, path);
  } finally {
    await context?.close().catch(() => {});
  }
  if (scene.undo) {
    try {
      await database.run(scene.undo);
    } catch (error) {
      problem ??= `the undo SQL failed: ${firstLine(error)}`;
    }
  }
  await database.restore();
  globalThis.__screenDiag.sceneEnd(problem);
  return problem;
}
