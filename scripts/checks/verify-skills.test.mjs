import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { inspectSkills, misplacedSkills } from "./verify-skills.mjs";

test("accepts root skill folders and flags nested ones and a root verify folder", () => {
  const files = [
    ".claude/skills/verify-stagekeeper/SKILL.md",
    ".claude/skills/verify-stagekeeper/features/inbox.md",
    ".agents/skills/verify-stagekeeper/SKILL.md",
    ".claude/settings.json",
    "plugin/.claude/skills/verify/SKILL.md",
    "src/fsd/.agents/skills/notes/SKILL.md",
    ".claude/skills/verify/SKILL.md",
    ".claude/skills/verifying/SKILL.md",
    "plugin/skills/watch/SKILL.md",
  ];
  assert.deepEqual(misplacedSkills(files).map(problem => problem.file), [
    "plugin/.claude/skills/verify/SKILL.md",
    "src/fsd/.agents/skills/notes/SKILL.md",
    ".claude/skills/verify/SKILL.md",
  ]);
});

test("reads tracked and untracked files and skips ignored ones", () => {
  const parent = realpathSync(tmpdir()), root = mkdtempSync(join(parent, "stagekeeper-skills-check-"));
  try {
    const put = (file, body = "x") => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), body);
    };
    execFileSync("git", ["init", "-q"], { cwd: root });
    put(".gitignore", "/scratch/\n");
    put("plugin/.claude/skills/fix/SKILL.md");
    put(".claude/skills/verify/SKILL.md");
    put("scratch/.claude/skills/kept/SKILL.md");
    execFileSync("git", ["add", ".gitignore", "plugin/.claude/skills/fix/SKILL.md"], { cwd: root });
    assert.deepEqual(inspectSkills(root).problems.map(problem => problem.file), [".claude/skills/verify/SKILL.md", "plugin/.claude/skills/fix/SKILL.md"]);
  } finally {
    assert.ok(root.startsWith(parent + sep));
    rmSync(root, { recursive: true, force: true });
  }
});
