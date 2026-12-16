import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const TEST_FILE = /\.test\.(?:mjs|cjs|js|ts|tsx|mts|cts)$/;
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function gitBytes(repo, ...args) {
  try {
    return execFileSync("git", ["--no-optional-locks", ...args], {
      cwd: repo,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    throw new Error(`git ${args[0]} failed: ${detail}`, { cause: error });
  }
}

function git(repo, ...args) {
  const output = gitBytes(repo, ...args);
  try {
    return UTF8.decode(output);
  } catch (error) {
    throw new Error(`Invalid UTF-8 from git ${args.map(arg => JSON.stringify(arg)).join(" ")}: ${error.message}`, { cause: error });
  }
}

export function repositoryRoot(cwd) {
  return realpathSync.native(git(cwd, "rev-parse", "--show-toplevel").replace(/\r?\n$/, ""));
}

function fields(output) {
  if (output === "") return [];
  if (!output.endsWith("\0")) throw new Error("Git returned an incomplete file list");
  return output.slice(0, -1).split("\0");
}

function trackedChanges(repo, base) {
  const entries = fields(git(repo, "diff", "--name-status", "-z", "--no-relative", "--no-ext-diff", "--no-textconv", "--find-renames", base, "--"));
  const changed = new Map();
  const deleted = new Set();
  for (let index = 0; index < entries.length;) {
    const status = entries[index++];
    const first = entries[index++];
    const rename = /^R\d+$/.test(status);
    const file = rename ? entries[index++] : first;

    if (!first || !file || (!rename && !/^[ADMT]$/.test(status))) {
      throw new Error(`Unexpected Git change status ${JSON.stringify(status)} for ${JSON.stringify(first)}`);
    }
    if (!TEST_FILE.test(file)) continue;
    if (status === "D") {
      deleted.add(file);
      continue;
    }
    const before = status !== "A" && TEST_FILE.test(first) ? first : null;
    if (status === "R100" && before) continue;
    changed.set(file, before);
  }
  return { changed, deleted };
}

function worktreeSource(repo, file) {
  const target = path.resolve(repo, file);
  const relative = path.relative(repo, target);
  try {
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
      || realpathSync.native(target) !== target || !lstatSync(target).isFile()) {
      throw new Error("Expected a regular file in the repository");
    }
    return UTF8.decode(readFileSync(target));
  } catch (error) {
    throw new Error(`Cannot read ${JSON.stringify(file)}: ${error.message}`, { cause: error });
  }
}

function allTestFiles(repo) {
  const files = new Set(fields(git(repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--")));
  for (const file of fields(git(repo, "ls-files", "-z", "--deleted", "--"))) files.delete(file);
  return [...files].filter(file => TEST_FILE.test(file)).sort();
}

const sourceDigest = source => createHash("sha256").update(source).digest("hex");

function removedSourceCounts(repo, base, deleted) {
  const counts = new Map();
  for (const file of deleted) {
    const digest = sourceDigest(gitBytes(repo, "show", `${base}:${file}`));
    counts.set(digest, (counts.get(digest) ?? 0) + 1);
  }
  return counts;
}

export function* testSources({ repo, base, all }) {
  if (all) {
    for (const file of allTestFiles(repo)) yield { file, text: worktreeSource(repo, file) };
    return;
  }

  const commit = git(repo, "rev-parse", "--verify", "--end-of-options", `${base}^{commit}`).trim();
  const { changed, deleted } = trackedChanges(repo, commit);
  const untracked = new Set(fields(git(repo, "ls-files", "-z", "--others", "--exclude-standard", "--")).filter(file => TEST_FILE.test(file)));
  for (const file of untracked) {
    if (!changed.has(file)) changed.set(file, deleted.delete(file) ? file : null);
  }

  let removed;
  for (const file of [...changed.keys()].sort()) {
    const text = worktreeSource(repo, file);
    const beforeFile = changed.get(file);
    if (beforeFile) {
      const before = git(repo, "show", `${commit}:${beforeFile}`);
      if (text !== before) yield { file, text, beforeFile, before };
      continue;
    }
    if (deleted.size && untracked.has(file)) {
      removed ??= removedSourceCounts(repo, commit, deleted);
      const digest = sourceDigest(text);
      const matches = removed.get(digest) ?? 0;
      if (matches > 0) {
        removed.set(digest, matches - 1);
        continue;
      }
    }
    yield { file, text };
  }
}
