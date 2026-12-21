import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ENGLISH_SINCE, judgeLanguage, koreanLines } from "./verify-written-language.mjs";

const AFTER = "2026-12-20T00:00:00Z";
const BEFORE = "2026-12-14T04:51:58Z";

test("reports the lines with Korean prose and ignores comments, code and link targets", () => {
  const cases = [
    ["English prose", "Adds a check.\n\nIt reads the body.", []],
    ["Korean sentence", "Adds a check.\n\n본문을 읽는다.", [3]],
    ["Korean heading", "## 테스트 변경\n\nNone", [1]],
    ["Korean inside an English sentence", "Renames \"목록 운영\" in the guide.", [1]],
    ["separate letters", "ㅋㅋ", [1]],
    ["code span", "Renames `목록 운영` in the guide.", []],
    ["double backtick span", "Keeps `` 없음 `x` `` as is.", []],
    ["fenced block", "Output:\n\n```text\n검사 통과\n```\n\nDone.", []],
    ["fence inside a list", "- Output:\n  ```\n  검사 통과\n  ```\n- 끝", [5]],
    ["tilde fence that holds backticks", "~~~\n```\n검사\n~~~\n끝", [5]],
    ["comment", "<!--\n한국어 안내\n-->\nText", []],
    ["comment marker in a code span", "Finds `<!-- x -->` and `<!--`.\n본문", [2]],
    ["unpaired backtick does not hide the next paragraph", "A ` alone.\n\n본문 `x`", [3]],
    ["link target", "See [the scenes](docs/architecture/verification.md#화면-촬영의-장면).", []],
    ["link text", "See [화면 촬영의 장면](docs/architecture/verification.md).", [1]],
    ["Windows line ends", "One\r\n둘\r\nThree\r\n넷", [2, 4]],
    ["no body", null, []],
  ];

  for (const [name, text, lines] of cases) assert.deepEqual(koreanLines(text), lines, name);
});

test("the pull request template passes as it is", () => {
  const template = readFileSync(new URL("../../.github/pull_request_template.md", import.meta.url), "utf8");

  assert.deepEqual(koreanLines(template), []);
});

test("fails on Korean written after the rule and names each place", () => {
  assert.deepEqual(judgeLanguage([
    { where: "title", text: "화면 정리", createdAt: AFTER },
    { where: "body", text: "Why\n이유\n결과", createdAt: AFTER },
  ]), {
    state: "failure",
    description: "Write it in English and put quoted Korean in backticks: title, body line 2, body line 3",
    found: [{ where: "title", line: 1 }, { where: "body", line: 2 }, { where: "body", line: 3 }],
  });
  assert.ok(judgeLanguage([{ where: "body", text: "한글\n".repeat(80), createdAt: AFTER }]).description.length <= 140);
});

test("passes English text and skips only text written before the rule", () => {
  const korean = createdAt => judgeLanguage([{ where: "body", text: "한국어", createdAt }]).state;

  assert.deepEqual(judgeLanguage([{ where: "title", text: "Tidy the plan page", createdAt: AFTER }]), { state: "success", description: "No Korean text outside code", found: [] });
  assert.deepEqual(judgeLanguage([{ where: "body", text: "한국어", createdAt: BEFORE }]), { state: "success", description: "Written before the English rule", found: [] });
  assert.equal(korean(ENGLISH_SINCE), "failure");
  assert.equal(korean(undefined), "failure");
});

test("the command checks a title and a body, or the texts of one account, and exits 1 only on Korean", () => {
  const parent = realpathSync(tmpdir()), root = mkdtempSync(join(parent, "stagekeeper-language-"));
  const script = fileURLToPath(new URL("./verify-written-language.mjs", import.meta.url));
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    return { status, found: stdout ? JSON.parse(stdout).found : null, stderr };
  };
  const body = join(root, "body.md"), texts = join(root, "texts.ndjson");
  try {
    writeFileSync(body, "## Summary\n\n요약\n");
    writeFileSync(texts, [
      { where: "body", text: "외부 이용자의 글", author: "visitor", createdAt: AFTER },
      { where: "old", text: "예전 댓글", author: "owner", createdAt: BEFORE },
      { where: "new", text: "새 댓글", author: "owner", createdAt: AFTER },
    ].map(text => JSON.stringify(text)).join("\n"));

    assert.deepEqual(run("--title=- Dash first"), { status: 0, found: [], stderr: "" });
    assert.deepEqual(run("--title=Add a check", "--body", body), { status: 1, found: [{ where: "body", line: 3 }], stderr: "" });
    assert.deepEqual(run("--title=Add a check", "--body", body, "--created-at", BEFORE), { status: 0, found: [], stderr: "" });
    assert.deepEqual(run("--texts", texts, "--author", "owner"), { status: 1, found: [{ where: "new", line: 1 }], stderr: "" });
    assert.equal(run("--texts", texts).status, 2);
    assert.equal(run().status, 2);
  } finally {
    assert.ok(root.startsWith(parent + sep));
    rmSync(root, { recursive: true, force: true });
  }
});
