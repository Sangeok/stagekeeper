import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const SKILL_FOLDER = /(?:^|\/)\.(?:claude|agents)\/skills\//;
const ROOT_SKILL_FOLDER = /^\.(?:claude|agents)\/skills\//;
const PERSONAL_VERIFY = /^\.claude\/skills\/verify\//;

export function misplacedSkills(files) {
  const problems = [];
  for (const file of files) {
    if (SKILL_FOLDER.test(file) && !ROOT_SKILL_FOLDER.test(file)) problems.push({ file, reason: "skill folders live only in .claude/skills/ and .agents/skills/ at the repository root" });
    else if (PERSONAL_VERIFY.test(file)) problems.push({ file, reason: "write app verification corrections in .claude/skills/verify-stagekeeper/, not .claude/skills/verify/" });
  }
  return problems;
}

export function inspectSkills(root = repository) {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean).sort();
  return { problems: misplacedSkills(files), files: files.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = inspectSkills();
    for (const { file, reason } of result.problems) console.error(`${file}: ${reason} (AGENTS.md, Checking screen changes)`);
    if (result.problems.length) process.exitCode = 1;
    else console.log(`Skill location check passed: ${result.files} files, skill folders only at the repository root.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Skill location check failed");
    process.exitCode = 1;
  }
}
