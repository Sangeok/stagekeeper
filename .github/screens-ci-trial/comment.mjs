import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [allDir, siteDir, dest, bodyFile] = process.argv.slice(2);
const { REPO, BASE_SHA, HEAD_SHA } = process.env;
const read = file => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const jobs = readdirSync(allDir).sort().map(name => {
  const dir = join(allDir, name);
  const [, clock, rep] = name.split("-");
  return { name, dir, clock, rep, compare: read(join(dir, "compare.json")), manifest: read(join(dir, "head/manifest.json")), timing: [read(join(dir, "base/timing.json")), read(join(dir, "head/timing.json"))] };
});
const pick = ["frozen-1", "shifted-1", "none-1"].map(key => jobs.find(job => job.name === `shots-${key}` && job.compare)).find(Boolean);
const lines = ["<!-- screens-ci-trial -->", `### 화면 비교 시험 (base \`${BASE_SHA.slice(0, 7)}\` → head \`${HEAD_SHA.slice(0, 7)}\`)`, ""];
let copied = 0;
if (!pick) lines.push("비교 결과를 만든 job이 없습니다.");
else {
  const changed = pick.compare.results.filter(entry => entry.result !== "identical");
  lines.push(`기준 job: \`${pick.clock} ${pick.rep}\` · 찍은 화면 ${pick.compare.results.length}개 · 픽셀이 다른 화면 ${changed.length}개 · 건너뛴 주소 ${pick.manifest?.skipped?.length ?? 0}개`, "");
  if (changed.length) {
    mkdirSync(join(siteDir, dest), { recursive: true });
    lines.push("| 화면 | base | head | 차이 |", "|---|---|---|---|");
    for (const entry of changed) {
      const cells = [];
      for (const [side, file] of [["base", `base/${entry.name}.png`], ["head", `head/${entry.name}.png`], ["diff", `head/${entry.name}.diff.png`]]) {
        const source = join(pick.dir, file);
        if (!existsSync(source)) {
          cells.push("—");
          continue;
        }
        copyFileSync(source, join(siteDir, dest, `${entry.name}.${side}.png`));
        copied += 1;
        cells.push(`<img src="https://raw.githubusercontent.com/${REPO}/{{SITE_SHA}}/${dest}/${entry.name}.${side}.png" width="300">`);
      }
      lines.push(`| \`${entry.route}\` ${entry.result}${entry.pixels ? ` ${entry.pixels}px` : ""}${entry.size ? ` ${entry.size.join("→")}` : ""} | ${cells.join(" | ")} |`);
    }
  } else lines.push("픽셀이 다른 화면이 없습니다.");
}
lines.push("", `<details><summary>job별 결과 (${jobs.length}개)</summary>`, "", "| 시계 | 반복 | 찍은 화면 | 같음 | 기준 내 | 다름 | 다른 화면 | 설치/실행/촬영 초 (base · head) |", "|---|---|---|---|---|---|---|---|");
for (const job of jobs) {
  const results = job.compare?.results ?? [];
  const count = result => results.filter(entry => entry.result === result).length;
  const different = results.filter(entry => !["identical", "within-threshold"].includes(entry.result));
  const timing = job.timing.map(entry => (entry ? `${entry.install}/${entry.launch}/${entry.capture}` : "—")).join(" · ");
  lines.push(`| ${job.clock} | ${job.rep} | ${job.compare ? results.length : "실패"} | ${count("identical")} | ${count("within-threshold")} | ${different.length} | ${different.map(entry => `\`${entry.route}\``).join(" ")} | ${timing} |`);
}
lines.push("", "</details>", "", "frozen job은 앱의 외부 fetch를 막고 찍습니다. 이 댓글은 2차 시험용 workflow가 매 push마다 고쳐 씁니다. 병합하지 않습니다.");
writeFileSync(bodyFile, lines.join("\n"));
console.log(`copied ${copied} images`);
