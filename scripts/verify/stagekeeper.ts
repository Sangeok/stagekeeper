import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";
import { encode } from "next-auth/jwt";
import { controlClosed, controlStatus, requestStop, TOKEN_VARIABLE } from "./control.mjs";
import { pingDatabase, prepareDatabase } from "./database.mjs";
import { commandLine, freePorts, isAlive, loopbackRefusal, spawnOwned, stopOwnedProcess, waitFor } from "./processes.mjs";
import { evidenceDirectory, newRunId, pointerFile, readJson, removeRun, RUN_MARKER, runFiles, runHomeEnvironment, writeJson } from "./run-files.mjs";
import { DEMO } from "./demo.mjs";
import { seedDemo } from "./seed";

const repository = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const COOKIE = "authjs.session-token";
const SESSION_SECONDS = 8 * 60 * 60;
const USAGE = "Usage: npm run app:verify -- launch [--reuse-build] | doctor | cleanup";
const SANDBOX_HINT = "In a Codex sandbox, enable network access for this command or run it outside the sandbox.";

type Files = ReturnType<typeof runFiles>;
type Child = { pid: number; control?: number };
type Source = { commit: string; changes: string };
type RunState = {
  runId: string; repository: string; phase: "starting" | "ready"; marker: string; token: string; startedAt: string; evidence: string; files: Files;
  database?: Child & { url?: string }; app?: Child & { url: string }; built?: Source;
};
type Outcome = "stopped" | "gone" | "not-owned" | "unknown" | "still-running";

const git = (...args: string[]) => execFileSync("git", args, { cwd: repository, encoding: "utf8", maxBuffer: 256 << 20 });

const APP_FILES = [".", ":(exclude)docs", ":(exclude).claude", ":(exclude).agents", ":(exclude).github", ":(exclude)tests", ":(exclude)scripts/verify", ":(exclude,glob)*.md"];

const APP_FILE = /^(?!(?:docs|\.claude|\.agents|\.github|tests|scripts\/verify)\/)(?![^/]+\.md$)/;

function source(): Source {
  const hash = createHash("sha256").update(git("diff", "HEAD", "--binary", "--", ...APP_FILES));
  for (const file of git("ls-files", "--others", "--exclude-standard", "-z", "--", ...APP_FILES).split("\0").filter(Boolean).sort()) {
    const stat = statSync(join(repository, file), { throwIfNoEntry: false });
    hash.update(`${file}\0${stat?.size}\0${stat?.mtimeMs}\0`);
  }
  const committed = git("ls-tree", "-r", "-z", "HEAD").split("\0").filter(line => APP_FILE.test(line.slice(line.indexOf("\t") + 1)));
  const tree = createHash("sha256").update(committed.join("\0")).digest("hex");
  return { commit: tree, changes: hash.digest("hex") };
}

const branch = () => {
  const name = git("rev-parse", "--abbrev-ref", "HEAD").trim();
  return name === "HEAD" ? git("rev-parse", "--short", "HEAD").trim() : name;
};

function started(pid: number | undefined): number {
  if (pid === undefined) throw new Error("The process did not start");
  return pid;
}

function recordedRun(): RunState | null {
  const pointer = readJson(pointerFile(repository)) as { runId?: string } | null;
  if (!pointer?.runId) return null;
  return (readJson(runFiles(pointer.runId).state) as RunState | null)
    ?? ({ runId: pointer.runId, marker: `${RUN_MARKER}${pointer.runId}`, token: "", files: runFiles(pointer.runId) } as RunState);
}

const tail = (file: string, lines = 30) => (existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n").slice(-lines).join("\n") : "");

const localDatabaseUrl = () => {
  const file = join(repository, ".env");
  return process.env.DATABASE_URL ?? (existsSync(file) ? parse(readFileSync(file)).DATABASE_URL : undefined);
};

async function signedIn(url: string, cookie: string) {
  try {
    const response = await fetch(`${url}/projects`, { headers: { cookie }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
    return response.status === 200 && (await response.text()).includes(DEMO.name);
  } catch {
    return false;
  }
}

async function ownership(state: RunState, child: Child | undefined): Promise<"owned" | "absent" | "unknown"> {
  if (!child) return "absent";
  if (child.control !== undefined && state.token) {
    const status = await controlStatus(child.control, state.token) as { runId?: string; pid?: number } | null;
    if (status?.runId === state.runId && status.pid === child.pid) return "owned";
  }
  if (!isAlive(child.pid)) return "absent";
  const command = commandLine(child.pid);
  if (command === null) return "unknown";
  return command.includes(state.marker) ? "owned" : "absent";
}

async function stopChild(state: RunState, child: Child | undefined): Promise<Outcome | null> {
  if (!child) return null;
  if (child.control !== undefined && state.token) {
    const status = await controlStatus(child.control, state.token) as { runId?: string; pid?: number } | null;
    if (status?.runId === state.runId && status.pid === child.pid && await requestStop(child.control, state.token)) {
      const closed = await waitFor(() => controlClosed(child.control!), { timeoutMs: 30_000, what: "The process" }).then(() => true, () => false);
      return closed ? "stopped" : "still-running";
    }
  }
  return await stopOwnedProcess(child.pid, state.marker) as Outcome;
}

async function launch(reuseBuild: boolean) {
  if (recordedRun()) throw new Error("A run is already recorded for this worktree. Run `npm run app:verify -- doctor` to check it or `npm run app:verify -- cleanup` to end it.");
  const refusal = await loopbackRefusal();
  if (refusal) throw new Error(`This process cannot listen on 127.0.0.1 (${refusal}). ${SANDBOX_HINT}`);
  const runId = newRunId();
  const files = runFiles(runId);
  const state: RunState = {
    runId, repository, phase: "starting", marker: `${RUN_MARKER}${runId}`, token: randomBytes(32).toString("hex"),
    startedAt: new Date().toISOString(), evidence: evidenceDirectory(branch()), files,
  };
  mkdirSync(files.home, { recursive: true });
  mkdirSync(state.evidence, { recursive: true });
  writeJson(files.state, state);
  writeJson(pointerFile(repository), { runId, repository });
  let step = "database";
  try {
    const [port, databasePort, shadowDatabasePort, streamsPort, appPort] = await freePorts(5);
    const databasePid = started(spawnOwned(join(repository, "scripts/verify/database-server.mjs"), [state.marker, `--ready=${files.database}`, `--ports=${JSON.stringify({ port, databasePort, shadowDatabasePort, streamsPort })}`], {
      cwd: repository, env: { ...process.env, ...runHomeEnvironment(files.home), [TOKEN_VARIABLE]: state.token }, log: files.databaseLog,
    }));
    state.database = { pid: databasePid };
    writeJson(files.state, state);
    const ready = await waitFor(() => readJson(files.database) as { url: string; control: number } | null, { timeoutMs: 180_000, alive: () => isAlive(databasePid), what: "The database" });
    state.database = { pid: databasePid, control: ready.control };
    writeJson(files.state, state);
    step = "migrations";
    const databaseUrl = await prepareDatabase(ready.url, runId, repository, localDatabaseUrl());
    state.database = { pid: databasePid, control: ready.control, url: databaseUrl };
    step = "demo data";
    const fixture = await seedDemo(databaseUrl);
    writeJson(files.state, state);
    step = "build";
    if (!reuseBuild || !existsSync(join(repository, ".next/BUILD_ID"))) {
      const log = openSync(files.buildLog, "w");
      try {
        execFileSync(process.execPath, [join(repository, "scripts/build.mjs")], {
          cwd: repository, env: { ...process.env, DATABASE_URL: databaseUrl, NEXT_TELEMETRY_DISABLED: "1", CHECKPOINT_DISABLE: "1" },
          stdio: ["ignore", log, log], windowsHide: true,
        });
      } finally {
        closeSync(log);
      }
    }
    state.built = source();
    step = "app";
    const url = `http://127.0.0.1:${appPort}`;
    const secret = randomBytes(32).toString("hex");
    const appPid = started(spawnOwned(join(repository, "scripts/verify/app-server.mjs"), [state.marker, `--port=${appPort}`, `--ready=${files.app}`], {
      cwd: repository, log: files.appLog,
      env: { ...process.env, DATABASE_URL: databaseUrl, AUTH_SECRET: secret, AUTH_URL: url, AUTH_TRUST_HOST: "true", HARNESS_PUBLIC_URL: url, NEXT_TELEMETRY_DISABLED: "1", [TOKEN_VARIABLE]: state.token },
    }));
    state.app = { url, pid: appPid };
    writeJson(files.state, state);
    const app = await waitFor(() => readJson(files.app) as { control: number } | null, { timeoutMs: 60_000, alive: () => isAlive(appPid), what: "The app" });
    state.app = { url, pid: appPid, control: app.control };
    writeJson(files.state, state);
    const value = await encode({ token: { uid: fixture.userId, name: DEMO.login }, secret, salt: COOKIE, maxAge: SESSION_SECONDS });
    writeFileSync(files.sessionCookie, `${COOKIE}=${value}; path=/; SameSite=Lax\n`, { mode: 0o600 });
    writeJson(files.storageState, { cookies: [{ name: COOKIE, value, domain: "127.0.0.1", path: "/", expires: Math.floor(Date.now() / 1000) + SESSION_SECONDS, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] });
    await waitFor(() => signedIn(url, `${COOKIE}=${value}`), { timeoutMs: 180_000, alive: () => isAlive(appPid), what: "The app" });
    state.phase = "ready";
    writeJson(files.state, state);
  } catch (error) {
    const detail = error instanceof Error ? `${error.message.split("\n")[0]}${"stderr" in error && error.stderr ? `\n${String(error.stderr).slice(-3000)}` : ""}` : String(error);
    const log = ({ database: files.databaseLog, build: files.buildLog, app: files.appLog } as Record<string, string>)[step];
    const last = log ? tail(log, step === "build" ? 60 : 30) : "";
    await cleanup(true).catch((problem: unknown) => console.error(problem instanceof Error ? problem.message : String(problem)));
    throw new Error(`Launch failed at ${step}: ${detail}${last ? `\n--- last log lines ---\n${last}` : ""}`);
  }
  console.log([
    `Stagekeeper is running at ${state.app!.url} (run ${runId}).`,
    `Signed in as ${DEMO.login}; project "${DEMO.name}" is at ${state.app!.url}/p/${DEMO.slug}.`,
    `Sign in a browser: open ${state.app!.url}/login, set document.cookie to the line in ${files.sessionCookie}, then open /projects.`,
    `Playwright storage state: ${files.storageState}`,
    `Database (stagekeeper_test_*): the database.url field of ${files.state}`,
    `Save screenshots and notes in ${state.evidence}`,
    "Check it with `npm run app:verify -- doctor`; end it with `npm run app:verify -- cleanup`.",
  ].join("\n"));
}

async function doctor() {
  const results: [boolean, string][] = [];
  const check = (ok: boolean, line: string) => results.push([ok, line]);
  const refusal = await loopbackRefusal();
  check(!refusal, refusal ? `listen on 127.0.0.1 refused (${refusal}). ${SANDBOX_HINT}` : "this process can listen on 127.0.0.1");
  const state = recordedRun();
  if (!state) check(false, "no run is recorded for this worktree. Start one with `npm run app:verify -- launch`.");
  else {
    check(state.phase === "ready", state.phase === "ready" ? `run ${state.runId} finished launching` : `run ${state.runId} did not finish launching. Run cleanup, then launch.`);
    for (const [name, child] of [["database", state.database], ["app", state.app]] as const) {
      const owner = await ownership(state, child);
      check(owner === "owned", owner === "owned" ? `the ${name} process of this run is running`
        : owner === "unknown" ? `the ${name} process cannot be inspected from here. ${SANDBOX_HINT}`
        : `the ${name} process is not running. Read ${name === "app" ? state.files.appLog : state.files.databaseLog}, then run cleanup and launch.`);
    }
    if (state.database?.url) {
      const reachable = await pingDatabase(state.database.url).then(() => true, () => false);
      check(reachable, reachable ? "the stagekeeper_test_* database answers" : "the database does not answer. Run cleanup, then launch.");
    }
    if (state.app) {
      const cookie = existsSync(state.files.sessionCookie) ? readFileSync(state.files.sessionCookie, "utf8").split(";")[0] : "";
      const ok = await signedIn(state.app.url, cookie);
      check(ok, ok ? `/projects shows "${DEMO.name}" to the signed-in fixture user at ${state.app.url}` : "/projects does not show the demo project to the fixture session. Run cleanup, then launch.");
    }
    if (state.built) {
      const now = source();
      const current = now.commit === state.built.commit && now.changes === state.built.changes;
      check(current, current ? "the build matches the current files" : "the files changed after the build. Run cleanup, then launch, to see the change.");
    }
    console.log(`evidence: ${state.evidence}`);
  }
  for (const [ok, line] of results) console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
  if (results.some(([ok]) => !ok)) process.exitCode = 1;
}

async function cleanup(quiet = false) {
  const state = recordedRun();
  if (!state) {
    if (!quiet) console.log("No run is recorded for this worktree.");
    return;
  }
  const outcomes: [string, Outcome][] = [];
  for (const [name, child] of [["app", state.app], ["database", state.database]] as const) {
    const outcome = await stopChild(state, child);
    if (outcome) outcomes.push([name, outcome]);
  }
  const held = outcomes.filter(([, outcome]) => outcome === "still-running" || outcome === "unknown");
  if (held.length) {
    throw new Error(`Could not confirm that ${held.map(([name, outcome]) => `the ${name} process (${outcome})`).join(" and ")} stopped; run ${state.runId} stays recorded. Try cleanup again. ${SANDBOX_HINT}`);
  }
  if (state.evidence && existsSync(state.files.dir)) {
    const logs = join(state.evidence, `logs-${state.runId}`);
    mkdirSync(logs, { recursive: true });
    for (const file of [state.files.appLog, state.files.databaseLog, state.files.buildLog]) if (existsSync(file)) copyFileSync(file, join(logs, file.split(/[\\/]/).at(-1)!));
  }
  removeRun(state.runId);
  rmSync(pointerFile(repository), { force: true });
  if (!quiet) {
    for (const [name, outcome] of outcomes) console.log(`${name}: ${outcome}`);
    console.log(`Removed run ${state.runId}. Evidence kept in ${state.evidence ?? "(none)"}`);
  }
}

const [command, ...rest] = process.argv.slice(2);
const commands: Record<string, () => Promise<void>> = { launch: () => launch(rest.includes("--reuse-build")), doctor, cleanup: () => cleanup() };
if (!commands[command]) {
  console.error(USAGE);
  process.exitCode = 2;
} else {
  commands[command]().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
