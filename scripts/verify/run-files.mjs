import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const RUN_MARKER = "--stagekeeper-verify-run=";

export const verifyRoot = (base = tmpdir()) => join(base, "stagekeeper-verify");

export const newRunId = () => `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

export function runFiles(runId, base) {
  if (!/^[a-z0-9]+$/.test(runId)) throw new Error(`invalid run id: ${runId}`);
  const dir = join(verifyRoot(base), "runs", runId);
  return {
    dir,
    home: join(dir, "home"),
    state: join(dir, "state.json"),
    database: join(dir, "database.json"),
    app: join(dir, "app.json"),
    storageState: join(dir, "storage-state.json"),
    sessionCookie: join(dir, "session-cookie.txt"),
    databaseLog: join(dir, "database.log"),
    buildLog: join(dir, "build.log"),
    appLog: join(dir, "app.log"),
  };
}

export const removeRun = (runId, base) => rmSync(runFiles(runId, base).dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });

export const pointerFile = (worktree, base) =>
  join(verifyRoot(base), "worktrees", `${createHash("sha256").update(worktree).digest("hex").slice(0, 16)}.json`);

export const evidenceDirectory = (branch, base) => join(verifyRoot(base), "evidence", branch.replace(/[^\w.-]+/g, "-"));

export function runHomeEnvironment(home) {
  return {
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: join(home, "AppData", "Local"),
    APPDATA: join(home, "AppData", "Roaming"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_STATE_HOME: join(home, ".local", "state"),
  };
}

export function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}
