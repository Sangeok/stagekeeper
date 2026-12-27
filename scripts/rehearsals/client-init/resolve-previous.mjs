import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function fetchPrevious(cwd, pinned) {
  const git = (...args) => execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  const sha = /^[a-f0-9]{40}$/;
  if (pinned != null && !sha.test(pinned)) throw new Error("Invalid previous commit");
  git("fetch","--no-tags","--depth","1","origin",pinned ?? "refs/heads/main");
  const commit = git("rev-parse","--verify","FETCH_HEAD^{commit}");
  if (!sha.test(commit) || (pinned != null && commit !== pinned)) throw new Error("Previous commit mismatch");
  git("cat-file","-e",commit + "^{tree}");
  return commit;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pinned = process.env.GITHUB_EVENT_NAME === "workflow_dispatch" ? process.env.RELEASE_PREVIOUS || "" : null;
  try { appendFileSync(process.env.GITHUB_OUTPUT,"commit="+fetchPrevious(process.cwd(),pinned)+"\n"); }
  catch { console.error("Could not fetch the exact previous release into the installation checkout"); process.exitCode=1; }
}
