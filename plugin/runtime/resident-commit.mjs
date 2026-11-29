import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import path from "node:path";
import { safeTarget } from "./file-ownership.mjs";
import { childEnvironment } from "./codex-thread.mjs";
import { createRoleFiles } from "./role-files.mjs";
import { residentRoleReportPath } from "./report-artifacts.mjs";

const emptyConfig = process.platform === "win32" ? "NUL" : devNull;

export class ResidentCommitInputError extends Error {}

const scopeName = name => process.platform === "win32" ? name.toLowerCase() : name;
const protectedFile = name => name.split("/").some(part => /^(?:\.git(?:$|\b)|\.codex$|\.claude$|\.env(?:$|\.)|node_modules$)/i.test(part))
  || ["harness.json", "harness.lock.json", "CLAUDE.md", "AGENTS.md", ".mcp.json"].some(file => scopeName(file) === scopeName(name)) || scopeName(name).startsWith("docs/harness/");

export function residentGit(root, args, options = {}) {
  const { raw = false, ...settings } = options;
  const result = execFileSync("git", ["-C", root, "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "commit.gpgsign=false", ...args],
    { encoding: "utf8", windowsHide: true, maxBuffer: 2 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"],
      env: { ...childEnvironment(), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: emptyConfig, GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0" }, ...settings });
  return raw ? result : result.trim();
}

export function commitResidentArtifacts({ root, branch, key, next, board, workspaces, files }) {
  if (!/^[A-Za-z0-9_-]+$/.test(key ?? "") || !Array.isArray(files) || files.length === 0 || files.length > 100) throw new Error("Explicit artifact files required");
  if (residentGit(root, ["symbolic-ref", "--short", "HEAD"]) !== branch) throw new Error("Resident branch changed");
  const accepting = next.action === "accept";
  if (next.key !== key || (!accepting && !(next.action === "wait" && next.on === "handoff" && next.resume?.key === key))) throw new Error("Current handoff or acceptance required");
  const artifact = accepting ? `docs/agents/main-loop/${key}.md`
    : typeof next.note === "string" ? path.relative(root, safeTarget(root, next.note.trim())).replaceAll("\\", "/") : null;
  const role = next.resume?.agent;
  const workspace = workspaces.find(value => value.agent === role);
  if (!accepting && ![`docs/plans/${key}.md`, `docs/agents/${role}/${key}.md`].includes(artifact)) throw new Error("Current artifact path required");
  const within = (name, directory) => directory === "." || scopeName(name) === scopeName(directory) || scopeName(name).startsWith(scopeName(directory).replace(/\/$/, "") + "/");
  const permitted = name => !protectedFile(name) && (name === artifact || (!accepting && board.status === "implementing" && workspace
    && !/^docs\/(?:agents|plans)(?:\/|$)/i.test(name) && within(name, workspace.path)
    && !(workspace.readOnly ?? []).some(scope => within(name, scope))
    && !workspaces.some(other => other.agent !== role && within(name, other.path))));
  if (!files.some(file => file.path === artifact) || new Set(files.map(file => file.path)).size !== files.length)
    throw new ResidentCommitInputError(`Include the current artifact ${artifact} exactly once, using repository-relative paths with forward slashes for every file.`);
  return commitSelectedArtifacts({ root, branch, files, artifact, permitted, label: key, operation: accepting ? "acceptance" : "handoff" });
}

export function recordResidentRoleReport({ root, branch, agent, threadId, report, commitPermission }) {
  const artifact = residentRoleReportPath(agent);
  if (!artifact || commitPermission !== true || !/^[A-Za-z0-9_-]{1,100}$/.test(threadId ?? "")
    || typeof report !== "string" || !report.trim() || Buffer.byteLength(report) > 512 * 1024 || /\b(?:hs_|hu_|ho_)[A-Za-z0-9_-]+/.test(report)) throw new Error("A completed bounded role report and current commit permission are required");
  if (residentGit(root, ["symbolic-ref", "--short", "HEAD"]) !== branch) throw new Error("Resident branch changed");
  const target = safeTarget(root, artifact), broker = createRoleFiles({ ":root": "deny", [root]: "read", [target]: "write" }, "main-loop");
  const marker = `<!-- harness:role-report:${threadId} -->`, endMarker = `<!-- harness:role-report-end:${threadId} -->`;
  try {
    broker.resolveRead(target);
    const present = existsSync(target);
    if (present && lstatSync(target).size > 1024 * 1024) throw new Error("Resident report log is too large");
    const previous = present ? readFileSync(target, "utf8") : "", oldHash = present ? createHash("sha256").update(previous).digest("hex") : null;
    const start = previous.indexOf(marker);
    if (start >= 0) {
      const end = previous.indexOf(endMarker, start), recorded = previous.slice(start + marker.length, end);
      if (end < 0 || previous.indexOf(marker, start + marker.length) >= 0 || recorded.slice(recorded.indexOf("\n\n") + 2).trim() !== report.trim()) throw new Error("The recorded role report changed; preserve the owner's log");
    }
    const content = start >= 0 ? previous : `${previous}${previous && !previous.endsWith("\n") ? "\n" : ""}\n${marker}\n## ${new Date().toISOString()}\n\n${report.trim()}\n${endMarker}\n`;
    const written = broker.call("role_file_write", { path: target, content, expectedHash: oldHash });
    return commitSelectedArtifacts({ root, branch, files: [{ path: artifact, hash: written.hash }], artifact,
      permitted: name => name === artifact, label: agent, operation: "report" });
  } finally { broker.close(); }
}

export function commitResidentPlanRevision({ root, branch, key, planPath, baseCommit, content, expectedHash }) {
  if (!/^[A-Za-z0-9_-]+$/.test(key ?? "") || planPath !== `docs/plans/${key}.md` || !/^[a-f0-9]{40}$/.test(baseCommit ?? "")) throw new Error("The current submitted plan is required");
  if (typeof content !== "string" || !content.trim() || Buffer.byteLength(content) > 1024 * 1024) throw new ResidentCommitInputError("The revised plan must be nonempty text of at most 1 MiB.");
  if (residentGit(root, ["symbolic-ref", "--short", "HEAD"]) !== branch) throw new Error("Resident branch changed");
  try { residentGit(root, ["merge-base", "--is-ancestor", baseCommit, "HEAD"]); } catch { throw new Error("The submitted plan commit is not in the resident branch history"); }
  const target = safeTarget(root, planPath), broker = createRoleFiles({ ":root": "deny", [root]: "read", [target]: "write" }, "main-loop");
  try {
    const previous = readFileSync(target, "utf8");
    const written = broker.call("role_file_write", { path: target, content, expectedHash });
    try {
      return commitSelectedArtifacts({ root, branch, files: [{ path: planPath, hash: written.hash }], artifact: planPath, permitted: name => name === planPath, label: key, operation: "plan revision" });
    } catch (error) {
      broker.call("role_file_write", { path: target, content: previous, expectedHash: written.hash });
      throw error;
    }
  } finally { broker.close(); }
}

export function recordResidentPlanReviewRound({ root, branch, key, round, passes }) {
  if (!/^[A-Za-z0-9_-]+$/.test(key ?? "") || !round || !Array.isArray(passes) || passes.length === 0) throw new Error("A recorded plan review round is required");
  if (residentGit(root, ["symbolic-ref", "--short", "HEAD"]) !== branch) throw new Error("Resident branch changed");
  const artifact = `docs/agents/main-loop/${key}.md`, target = safeTarget(root, artifact);
  const marker = `<!-- harness:plan-review-round:${round.item}:${round.entered} -->`, endMarker = `<!-- harness:plan-review-round-end:${round.item}:${round.entered} -->`;
  const broker = createRoleFiles({ ":root": "deny", [root]: "read", [target]: "write" }, "main-loop");
  try {
    broker.resolveRead(target);
    const present = existsSync(target), previous = present ? readFileSync(target, "utf8") : "";
    const start = previous.indexOf(marker);
    if (start >= 0 && previous.indexOf(endMarker, start) < 0) throw new Error("The recorded plan review round changed; preserve the owner's log");
    const section = passes.map((pass, index) => `### Pass ${index + 1} — plan ${pass.planCommit}\n\n${pass.report.trim()}${pass.truncated ? "\n\n(Report truncated.)" : ""}\n`).join("\n");
    const content = start >= 0 ? previous
      : `${previous}${previous && !previous.endsWith("\n") ? "\n" : ""}\n${marker}\n## Plan review held — ${new Date().toISOString()}\n\nThe review was held after ${passes.length} independent plan-verifier ${passes.length === 1 ? "pass" : "passes"}.\n\n${section}${endMarker}\n`;
    if (Buffer.byteLength(content) > 1024 * 1024) throw new Error("The round log would exceed 1 MiB");
    const hash = start >= 0
      ? createHash("sha256").update(readFileSync(target)).digest("hex")
      : broker.call("role_file_write", { path: target, content, expectedHash: present ? createHash("sha256").update(previous).digest("hex") : null }).hash;
    return commitSelectedArtifacts({ root, branch, files: [{ path: artifact, hash }], artifact, permitted: name => name === artifact, label: key, operation: "plan review round" });
  } finally { broker.close(); }
}

function commitSelectedArtifacts({ root, branch, files, artifact, permitted, label, operation }) {
  const prepared = files.map(file => {
    if (typeof file.path !== "string" || file.path.includes("\\") || !permitted(file.path) || !/^[a-f0-9]{64}$/.test(file.hash ?? "")) throw new Error("Commit path or hash refused");
    const target = safeTarget(root, file.path), relative = path.relative(root, target).replaceAll("\\", "/");
    if (relative !== file.path || path.relative(realpathSync.native(root), realpathSync.native(target)).replaceAll("\\", "/") !== file.path) throw new Error("Noncanonical commit path refused");
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new Error("Commit file type or size refused");
    const bytes = readFileSync(target);
    if (createHash("sha256").update(bytes).digest("hex") !== file.hash) throw new Error("Commit file changed");
    return { name: file.path, bytes, mode: stat.mode & 0o111 ? "100755" : "100644" };
  });
  const index = residentGit(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  safeTarget(realpathSync(path.dirname(index)), path.basename(index));
  const lock = index + ".lock", descriptor = openSync(lock, "wx", 0o600), identity = lstatSync(lock, { bigint: true });
  let scratch, renamed = false, published = false;
  const ownsLock = () => { const current = lstatSync(lock, { bigint: true }); return !current.isSymbolicLink() && current.ino === identity.ino && current.dev === identity.dev; };
  try {
    if (identity.isSymbolicLink() || identity.ino !== fstatSync(descriptor, { bigint: true }).ino) throw new Error("Commit lock identity changed");
    if (residentGit(root, ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--name-only"]) !== "") throw new Error("Existing staged work must be preserved");
    const before = residentGit(root, ["rev-parse", "HEAD"]);
    scratch = mkdtempSync(path.join(realpathSync(tmpdir()), "harness-commit-"));
    mkdirSync(path.join(scratch, "hooks"));
    const temporaryIndex = path.join(scratch, "index");
    if (existsSync(index)) writeFileSync(temporaryIndex, readFileSync(index), { flag: "wx" });
    const env = { ...childEnvironment(), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: emptyConfig, GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0", GIT_INDEX_FILE: temporaryIndex };
    const git = (args, options = {}) => residentGit(root, ["-c", `core.hooksPath=${path.join(scratch, "hooks")}`, ...args], { ...options, env });
    if (!existsSync(temporaryIndex)) git(["read-tree", before]);
    for (const file of prepared) {
      const object = git(["hash-object", "-w", "--stdin"], { input: file.bytes });
      git(["update-index", "--add", "--cacheinfo", file.mode, object, file.name]);
    }
    const tree = git(["write-tree"]), previousTree = git(["rev-parse", `${before}^{tree}`]);
    const commit = tree === previousTree ? before : git(["-c", "user.name=Stagekeeper", "-c", "user.email=stagekeeper@localhost", "commit-tree", tree, "-p", before, "-m", `Stagekeeper: ${label} ${operation}`]);
    for (const file of prepared) {
      if (!readFileSync(safeTarget(root, file.name)).equals(file.bytes)) throw new Error("Commit file changed");
      if (!git(["cat-file", "blob", `${commit}:${file.name}`], { encoding: null, raw: true }).equals(file.bytes)) throw new Error("Committed artifact differs");
    }
    if (!ownsLock() || residentGit(root, ["symbolic-ref", "--short", "HEAD"]) !== branch) throw new Error("Commit ownership changed");
    writeFileSync(descriptor, readFileSync(temporaryIndex));
    if (commit !== before) { git(["update-ref", "-m", `Stagekeeper: ${label}`, `refs/heads/${branch}`, commit, before]); published = true; }
    else if (git(["rev-parse", "HEAD"]) !== before) throw new Error("HEAD changed while preparing commit");
    closeSync(descriptor);
    renameSync(lock, index); renamed = true;
    return { commit, path: artifact, files: prepared.map(file => file.name) };
  } finally {
    if (!renamed) { try { closeSync(descriptor); } catch { } if (!published && existsSync(lock) && ownsLock()) unlinkSync(lock); }
    if (scratch && path.dirname(scratch) === realpathSync(tmpdir()) && path.basename(scratch).startsWith("harness-commit-")) rmSync(scratch, { recursive: true });
  }
}
