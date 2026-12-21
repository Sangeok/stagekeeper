import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { screenFiles } from "../checks/verify-pr-screens.mjs";
import { parseArgs } from "./index.mjs";
import { CONTEXT } from "../../.github/actions/screen-judge/shadow-policy.mjs";
import { RERUN_CONTEXT } from "../../.github/actions/screen-judge/rerun-intent.mjs";
import { OBSERVATIONAL_STATUSES, OVERRIDES, SCREEN_JUDGE, WORKFLOW_PATH, isScreenFile, judgeRunName, screenJudgeStatus } from "./screen-judge-status.mjs";

const HEAD = "a".repeat(40);
const ENFORCED = { enforced: true };
const run = overrides => ({ display_title: judgeRunName(7, HEAD), event: "workflow_dispatch", head_branch: "dev", path: WORKFLOW_PATH, status: "completed", conclusion: "success", ...overrides });

async function refusal({ files = [{ filename: "src/fsd/pages/billing/ui/billing-page.tsx", status: "modified" }], runs = [run()], override, config = ENFORCED, fail } = {}) {
  const calls = [];
  const get = async suffix => {
    calls.push(suffix);
    if (fail?.(suffix)) throw new Error("GitHub API unavailable");
    if (suffix.startsWith("/pulls/7/files")) return suffix.endsWith("page=1") ? files : [];
    if (suffix.startsWith("/actions/workflows/screen-judge.yml/runs")) return { workflow_runs: runs };
    throw new Error(`unexpected ${suffix}`);
  };
  const status = await screenJudgeStatus({ get, number: 7, head: HEAD, override, config });
  return { reason: status.refusal, override: status.override, calls };
}

test("the judge check is on, asks nothing when turned off and only lists the files of a pull request without screen files", async () => {
  assert.equal(SCREEN_JUDGE.enforced, true);
  assert.deepEqual(await refusal({ config: { enforced: false }, override: "judge-wrong" }), { reason: null, override: null, calls: [] });
  const { reason, calls } = await refusal({ files: [{ filename: "scripts/pr/index.mjs", status: "modified" }, { filename: "src/fsd/x.test.ts", status: "added" }] });
  assert.equal(reason, null);
  assert.deepEqual(calls, ["/pulls/7/files?per_page=100&page=1"]);
});

test("a screen pull request merges only after the latest dev judgment of its head succeeded", async () => {
  assert.deepEqual(await refusal({ override: "judge-wrong" }).then(({ reason, override }) => ({ reason, override })), { reason: null, override: null });
  assert.equal((await refusal({ runs: [] })).reason, "screen-judge-missing");
  assert.equal((await refusal({ runs: [run({ status: "in_progress", conclusion: null })] })).reason, "screen-judge-running");
  assert.equal((await refusal({ runs: [run({ conclusion: "failure" }), run()] })).reason, "screen-judge-stopped");
  assert.equal((await refusal({ runs: [run({ display_title: judgeRunName(7, "b".repeat(40)) })] })).reason, "screen-judge-missing");
  assert.equal((await refusal({ runs: [run({ head_branch: "harness/x" })] })).reason, "screen-judge-missing");
  assert.equal((await refusal({ runs: [run({ event: "push" })] })).reason, "screen-judge-missing");
  assert.equal((await refusal({ runs: [run({ path: ".github/workflows/other.yml" })] })).reason, "screen-judge-missing");
  assert.equal((await refusal({ files: [{ filename: "tests/screens/remove.json", previous_filename: undefined, status: "removed" }] })).reason, null);
  assert.equal((await refusal({ files: [{ filename: "docs/x.md", previous_filename: "src/app/page.tsx", status: "renamed" }], runs: [] })).reason, "screen-judge-missing");
});

test("a stop is passed only with a named reason, and screen-wrong only when the pull request adds a bug record", async () => {
  const stopped = [run({ conclusion: "failure" })];
  for (const override of OVERRIDES.filter(reason => reason !== "screen-wrong")) {
    const result = await refusal({ runs: stopped, override });
    assert.deepEqual([result.reason, result.override], [null, override]);
  }
  assert.equal((await refusal({ runs: stopped, override: "looks-fine" })).reason, "screen-judge-stopped");
  assert.equal((await refusal({ runs: stopped, override: "screen-wrong" })).reason, "screen-judge-bug-missing");
  const withBug = [{ filename: "src/app/page.tsx", status: "modified" }, { filename: "docs/bugs/active/plan-table.md", status: "added" }];
  assert.deepEqual(await refusal({ files: withBug, runs: stopped, override: "screen-wrong" }).then(({ reason, override }) => [reason, override]), [null, "screen-wrong"]);
  assert.equal((await refusal({ files: [withBug[0], { ...withBug[1], status: "modified" }], runs: stopped, override: "screen-wrong" })).reason, "screen-judge-bug-missing");
  assert.equal((await refusal({ runs: [], override: "judge-wrong" })).reason, "screen-judge-missing");
  assert.equal((await refusal({ runs: [run({ status: "queued" })], override: "judge-wrong" })).reason, "screen-judge-running");
});

test("an unreadable answer from GitHub is unverified, never a pass", async () => {
  assert.equal((await refusal({ fail: suffix => suffix.startsWith("/pulls") })).reason, "screen-judge-unverified");
  assert.equal((await refusal({ fail: suffix => suffix.includes("/runs") })).reason, "screen-judge-unverified");
  assert.equal((await refusal({ files: [{ filename: 7 }] })).reason, "screen-judge-unverified");
  assert.equal((await refusal({ runs: "none" })).reason, "screen-judge-unverified");
});

test("the screen file rule is the one the pr-screens check uses", () => {
  const files = [
    "src/app/(app)/p/[slug]/page.tsx", "src/app/globals.css", "src/fsd/widgets/turn-banner/ui/turn-banner.tsx", "tests/screens/remove.json",
    "src/app/api/projects/route.ts", "src/fsd/widgets/turn-banner/ui/turn-banner.test.ts", "src/fsd/pages/project-board/model/briefing.fixture.mjs",
    "src/fsd/shared/lib/testing/app-router.ts", "tests/screens/old/remove.json", "tests/screens/README.md", "src/server/pipeline/next.ts", "docs/ADR/README.md",
  ];
  assert.deepEqual(files.filter(isScreenFile), screenFiles(files));
});

test("complete takes one of the named override reasons and no other command takes one", () => {
  const complete = ["complete", "--task", randomUUID(), "--owner", "fixture", "--expected-state", "b".repeat(40), "--expected-head", HEAD,
    "--expected-instance", randomUUID(), "--request-id", randomUUID(), "--pr", "7", "--usage-ended"];
  for (const reason of OVERRIDES) assert.equal(parseArgs([...complete, "--screen-judge-override", reason]).screenJudgeOverride, reason);
  assert.equal(parseArgs([...complete]).screenJudgeOverride, undefined);
  assert.throws(() => parseArgs([...complete, "--screen-judge-override", "looks-fine"]), { code: "invalid-input" });
  const cleanup = ["cleanup", ...complete.slice(1, 13)];
  assert.throws(() => parseArgs([...cleanup, "--screen-judge-override", "judge-wrong"]), { code: "invalid-input" });
});

test("complete treats as observational exactly the statuses the screen verdict shadow writes", () => {
  assert.deepEqual([...OBSERVATIONAL_STATUSES].sort(), [CONTEXT, RERUN_CONTEXT].sort());
});
