import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sha256 } from "./score.mjs";

const MAX_HUNK_CHARACTERS = 8000;

const count = (text, mark) => text.split("\n").filter(line => line.startsWith(mark) && !line.startsWith(mark.repeat(3))).length;
export const deletesMore = text => count(text, "-") > count(text, "+");

const order = (items, seed) => items.map(item => [sha256(`${seed}:${item.text}`), item]).sort(([left], [right]) => left.localeCompare(right)).map(([, item]) => item);

export function sampleHunks(hunks, { seed, size }) {
  const unique = [...new Map(hunks.filter(hunk => hunk.text.length <= MAX_HUNK_CHARACTERS).map(hunk => [hunk.text, hunk])).values()];
  const deleting = order(unique.filter(hunk => deletesMore(hunk.text)), seed);
  const others = order(unique.filter(hunk => !deletesMore(hunk.text)), seed);
  const half = Math.min(Math.ceil(size / 2), deleting.length);
  const rest = others.slice(0, size - half);
  const picked = [...deleting.slice(0, half), ...rest, ...deleting.slice(half, half + size - half - rest.length)];
  return order(picked, seed).map((hunk, index) => ({ id: `hidden-${String(index + 1).padStart(2, "0")}`, commit: hunk.commit, file: hunk.file, expected: null, hunk: hunk.text }));
}

export function collectHunks({ repo, ref, testHunks }) {
  const git = args => execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const hunks = [];
  for (const line of git(["rev-list", "--no-merges", "--parents", ref]).split("\n").filter(Boolean)) {
    const [commit, parent] = line.split(" ");
    if (!parent) continue;
    for (const hunk of testHunks({ repo, base: parent, head: commit })) hunks.push({ commit, file: hunk.file, text: hunk.text });
  }
  return hunks;
}

async function main(argv) {
  const value = name => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : null;
  };
  const out = path.resolve(value("--out"));
  const seed = process.env.SAMPLE_SEED;
  if (!seed) throw new Error("SAMPLE_SEED is not set");
  if (existsSync(out)) throw new Error(`${out} already exists; delete it on purpose before sampling again`);
  const { testHunks } = await import(pathToFileURL(path.resolve(value("--judge"), "evaluate.mjs")).href);
  const hunks = collectHunks({ repo: path.resolve(value("--repo")), ref: value("--ref") ?? "origin/dev", testHunks });
  const cases = sampleHunks(hunks, { seed, size: Number(value("--size") ?? 36) });
  writeFileSync(out, cases.map(entry => JSON.stringify(entry)).join("\n") + "\n");
  console.log(`sampled ${cases.length} cases`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main(process.argv.slice(2));
