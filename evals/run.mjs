import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

export const listEvals = () =>
  readdirSync(here, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(path.join(here, entry.name, "eval.json")))
    .map(entry => ({ name: entry.name, ...JSON.parse(readFileSync(path.join(here, entry.name, "eval.json"), "utf8")) }));

function main(argv) {
  const split = argv.indexOf("--");
  const names = (split < 0 ? argv : argv.slice(0, split)).filter(arg => !arg.startsWith("--"));
  const extra = split < 0 ? [] : argv.slice(split + 1);
  const evals = listEvals();
  const selected = argv.includes("--all") ? evals : evals.filter(entry => names.includes(entry.name));
  const unknown = names.filter(name => !evals.some(entry => entry.name === name));
  if (unknown.length || !selected.length) {
    console.error(`Usage: npm run evals -- <name ...> | --all [-- options]\nEvals: ${evals.map(entry => `${entry.name} (${entry.tier})`).join(", ")}`);
    return 2;
  }
  let code = 0;
  for (const entry of selected) {
    console.log(`== ${entry.name}`);
    if (entry.workflow) {
      console.log(`runs in CI only: gh workflow run ${entry.workflow} --ref <branch>`);
      continue;
    }
    const [command, ...args] = entry.command;
    const result = spawnSync(command === "node" ? process.execPath : command, [...args, ...extra], { cwd: root, stdio: "inherit" });
    if (result.status !== 0) code = 1;
  }
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
