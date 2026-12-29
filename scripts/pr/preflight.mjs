import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { docBasis, linkedDocs, section } from "../../.github/actions/screen-judge/basis.mjs";
import { judgeScreens } from "../checks/verify-pr-screens.mjs";
import { judgeLanguage } from "../checks/verify-written-language.mjs";
import { screenNames } from "../verify/routes.mjs";

const REPO = "Sangeok/stagekeeper";
const BASE = "dev";
const PAGE = 100;
const PR_FILES_LIMIT = 3000;
const CHECKER = ".github/actions/test-weakening";
const OID = /^[a-f0-9]{40}$/;
const FEATURE_BRANCH = /^harness\/[a-zA-Z0-9][a-zA-Z0-9/_\-.]*$/;
const USAGE = [
  'npm run pr:preflight -- create --head harness/<topic> --title "<title>" --body-file <file> [--publish]',
  "npm run pr:preflight -- edit --pr <number> --body-file <file> [--publish]",
].join("\n");

function isFeatureBranch(value) {
  return typeof value === "string" && FEATURE_BRANCH.test(value) &&
    !value.includes("..") && value.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".lock") && !part.endsWith("."));
}

function input(argv) {
  const [command, ...args] = argv;
  const { values, tokens } = parseArgs({
    args, strict: true, tokens: true,
    options: {
      "body-file": { type: "string" },
      publish: { type: "boolean" },
      ...(command === "create" ? { head: { type: "string" }, title: { type: "string" } } : { pr: { type: "string" } }),
    },
  });
  if (new Set(tokens.map(token => token.name)).size !== tokens.length) throw new Error("Options must not be repeated");
  if (!values["body-file"] || !["create", "edit"].includes(command)) throw new Error(USAGE);
  if (command === "create" && (!isFeatureBranch(values.head) || !values.title?.trim())) throw new Error(USAGE);
  if (command === "edit" && !/^[1-9]\d{0,8}$/.test(values.pr ?? "")) throw new Error(USAGE);
  return { command, ...values };
}

function github(command, args) {
  return JSON.parse(command("gh", args));
}

function remoteRef(run, branch) {
  const key = `refs/heads/${branch}`;
  const route = `repos/${REPO}/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`;
  const value = github(run, ["api", "--hostname", "github.com", route]);
  if (value.ref !== key || value.object?.type !== "commit" || !OID.test(value.object.sha ?? "")) {
    throw new Error(`Could not verify the GitHub branch ${branch}`);
  }
  return value.object.sha;
}

function snapshot(run, args) {
  if (args.command === "create") {
    return { base: remoteRef(run, BASE), head: remoteRef(run, args.head), title: args.title };
  }
  const number = Number(args.pr);
  const pull = github(run, ["api", "--hostname", "github.com", `repos/${REPO}/pulls/${number}`]);
  if (pull.number !== number || pull.state !== "open" || pull.base?.ref !== BASE ||
    !Number.isSafeInteger(pull.changed_files) || pull.changed_files < 0 || pull.changed_files >= PR_FILES_LIMIT ||
    pull.base.repo?.full_name !== REPO || pull.head?.repo?.full_name !== REPO || !isFeatureBranch(pull.head.ref) ||
    typeof pull.title !== "string" || !pull.title.trim() || (pull.body !== null && typeof pull.body !== "string") ||
    !OID.test(pull.head.sha ?? "") || !OID.test(pull.base.sha ?? "")) {
    throw new Error("Could not verify an open same-repository pull request into dev");
  }
  if (remoteRef(run, BASE) !== pull.base.sha || remoteRef(run, pull.head.ref) !== pull.head.sha) {
    throw new Error("The pull request refs no longer match the remote branches; run preflight again");
  }
  return { base: pull.base.sha, head: pull.head.sha, branch: pull.head.ref, title: pull.title,
    previousBody: pull.body, fileCount: pull.changed_files };
}

function proposedFiles(run, { base, head }) {
  const common = run("git", ["merge-base", "--all", base, head]).trim();
  if (!OID.test(common)) throw new Error("Could not verify one merge base for the proposed PR");
  return run("git", ["diff", "--name-only", "--no-renames", "--no-relative", "-z", common, head, "--"]).split("\0").filter(Boolean);
}

function pullFiles(run, number, count) {
  const files = new Set();
  const filenames = new Set();
  for (let page = 1; page <= Math.ceil(count / PAGE); page++) {
    const route = `repos/${REPO}/pulls/${number}/files?per_page=${PAGE}&page=${page}`;
    const items = github(run, ["api", "--hostname", "github.com", route]);
    if (!Array.isArray(items) || items.length !== Math.min(PAGE, count - (page - 1) * PAGE)) {
      throw new Error("The GitHub PR file list is incomplete; nothing was published");
    }
    for (const item of items) {
      const { filename, previous_filename: previous, status } = item ?? {};
      if (typeof filename !== "string" || !filename || filenames.has(filename) ||
        ((status === "renamed" || previous !== undefined) && (typeof previous !== "string" || !previous))) {
        throw new Error("The GitHub PR file list could not be verified; nothing was published");
      }
      filenames.add(filename);
      files.add(filename);
      if (previous) files.add(previous);
    }
  }
  return [...files];
}

function staticTestChanges({ run, repo, base, merged, body }) {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), "stagekeeper-pr-preflight-"));
  try {
    const checkerDir = path.join(dir, CHECKER);
    mkdirSync(checkerDir, { recursive: true });
    const sources = run("git", ["ls-tree", "--name-only", "-z", `${base}:${CHECKER}`]).split("\0").filter(Boolean);
    if (!sources.includes("changes.mjs")) throw new Error("The dev commit has no test changes checker");
    for (const name of sources.filter(name => /^[a-zA-Z0-9_-]+\.(?:mjs|md)$/.test(name))) {
      writeFileSync(path.join(checkerDir, name), run("git", ["show", `${base}:${CHECKER}/${name}`]), { flag: "wx" });
    }
    const bodyFile = path.join(dir, "body.md");
    const outFile = path.join(dir, "result.json");
    writeFileSync(bodyFile, body, { flag: "wx" });
    run(process.execPath, [path.join(checkerDir, "changes.mjs"), "--repo", repo, "--base", base, "--head", merged,
      "--body", bodyFile, "--out", outFile]);
    const result = JSON.parse(readFileSync(outFile, "utf8"));
    if (!["success", "failure", "error"].includes(result?.state) ||
      typeof result.description !== "string" || typeof result.summary !== "string") {
      throw new Error("The base test changes checker returned an invalid result");
    }
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function treeScreens(run, merged, files) {
  const listed = run("git", ["ls-tree", "-r", "--name-only", "-z", merged, "--", "src/app", "tests/screens"]).split("\0").filter(Boolean);
  return screenNames([...listed, ...files]);
}

function linkedPlans(run, merged, body) {
  return linkedDocs(section(body, "Related")).filter(file => file.startsWith("docs/proposals/")).flatMap(file => {
    try {
      const text = docBasis(file, run("git", ["show", `${merged}:${file}`]));
      return text ? [{ file, text }] : [];
    } catch {
      return [];
    }
  });
}

function commandAt(repo) {
  return (file, args, inputText) => execFileSync(file, args, {
    cwd: repo, encoding: "utf8", input: inputText, stdio: [inputText === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
  });
}

function publish(run, args, checked, body, print) {
  const create = args.command === "create";
  const gh = create
    ? ["pr", "create", "--base", BASE, "--head", args.head, `--title=${checked.title}`]
    : ["pr", "edit", args.pr];
  let location = create ? "" : `https://github.com/${REPO}/pull/${args.pr}`;
  try {
    const output = run("gh", [...gh, "--repo", `github.com/${REPO}`, "--body-file", "-"], body).trim();
    if (create) location = output.split(/\r?\n/).at(-1);
    const number = /^https:\/\/github\.com\/Sangeok\/stagekeeper\/pull\/([1-9]\d{0,8})$/.exec(location)?.[1];
    if (!number) throw new Error("missing PR URL");
    const published = snapshot(run, { command: "edit", pr: number });
    if (published.base !== checked.base || published.head !== checked.head || published.title !== checked.title ||
      published.branch !== (create ? args.head : checked.branch) || published.previousBody !== body) {
      throw new Error("published snapshot differs");
    }
  } catch {
    const where = location.startsWith(`https://github.com/${REPO}/pull/`) ? location : "GitHub";
    throw new Error(`Publication could not be confirmed. Inspect ${where} before retrying.`);
  }
  print(location);
}

export function preflight(argv, { cwd = process.cwd(), run = commandAt(cwd), print = console.log } = {}) {
  if (argv.length === 1 && argv[0] === "--help") {
    print(USAGE);
    return 0;
  }
  const args = input(argv);
  const repo = run("git", ["rev-parse", "--show-toplevel"]).trim();
  const body = readFileSync(path.resolve(cwd, args["body-file"]), "utf8");
  const checked = snapshot(run, args);
  let merged;
  try {
    merged = run("git", ["merge-tree", "--write-tree", checked.base, checked.head]).trim();
  } catch {
    throw new Error("Could not compare the current GitHub base and head. Run git fetch origin, and resolve any merge conflicts before retrying.");
  }
  if (!OID.test(merged)) throw new Error("Could not verify the merge result");
  const language = judgeLanguage([{ where: "title", text: checked.title }, { where: "body", text: body }]);
  const files = args.command === "create" ? proposedFiles(run, checked) : pullFiles(run, args.pr, checked.fileCount);
  const screens = judgeScreens({ body, files, known: treeScreens(run, merged, files) });
  const tests = staticTestChanges({ run, repo, base: checked.base, merged, body });
  print(`Base ${checked.base} · head ${checked.head}`);
  print(`language: ${language.state} — ${language.description}`);
  print(`screens: ${screens.state} — ${screens.description}`);
  if (screens.state !== "success") for (const file of screens.screens) print(`- ${file}`);
  if (screens.screens.length) for (const { file, text } of linkedPlans(run, merged, body)) {
    print(`Not checked against the pictures. Copy what the screens must show from ${file} into Screen checks:\n${text}`);
  }
  print(`test-changes (static only): ${tests.state}\n${tests.summary}`);
  if ([language, screens, tests].some(result => result.state !== "success")) return 1;
  if (!args.publish) return 0;

  if (JSON.stringify(checked) !== JSON.stringify(snapshot(run, args))) {
    throw new Error("The pull request or remote refs changed during preflight; nothing was published");
  }
  publish(run, args, checked, body, print);
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    process.exitCode = preflight(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}