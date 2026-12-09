import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const [baseDir, headDir, outFile] = process.argv.slice(2);
const manifest = dir => JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const digest = buffer => createHash("sha256").update(buffer).digest("hex");
const before = new Map(manifest(baseDir).routes.map(shot => [shot.route, shot]));
const results = [];
for (const shot of manifest(headDir).routes) {
  const base = before.get(shot.route);
  if (!base) {
    results.push({ route: shot.route, name: shot.name, result: "added" });
    continue;
  }
  before.delete(shot.route);
  const a = readFileSync(join(baseDir, `${base.name}.png`));
  const b = readFileSync(join(headDir, `${shot.name}.png`));
  if (digest(a) === digest(b)) {
    results.push({ route: shot.route, name: shot.name, result: "identical" });
    continue;
  }
  const pa = PNG.sync.read(a);
  const pb = PNG.sync.read(b);
  if (pa.width !== pb.width || pa.height !== pb.height) {
    results.push({ route: shot.route, name: shot.name, result: "changed", size: [`${pa.width}x${pa.height}`, `${pb.width}x${pb.height}`] });
    continue;
  }
  const diff = new PNG({ width: pa.width, height: pa.height });
  const pixels = pixelmatch(pa.data, pb.data, diff.data, pa.width, pa.height, { threshold: 0.1 });
  writeFileSync(join(headDir, `${shot.name}.diff.png`), PNG.sync.write(diff));
  results.push({ route: shot.route, name: shot.name, result: pixels ? "changed" : "within-threshold", pixels, total: pa.width * pa.height });
}
for (const [route, shot] of before) results.push({ route, name: shot.name, result: "removed" });
writeFileSync(outFile, JSON.stringify({ results }, null, 2));
for (const entry of results) console.log(`${entry.result.padEnd(16)} ${entry.route}${entry.pixels ? ` ${entry.pixels}px` : ""}${entry.size ? ` ${entry.size.join(" -> ")}` : ""}`);
