import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { screenFiles } from "../checks/verify-pr-screens.mjs";
import { parseArgs } from "./index.mjs";
import { CONTEXT } from "../../.github/actions/screen-judge/shadow-policy.mjs";
import { RERUN_CONTEXT } from "../../.github/actions/screen-judge/rerun-intent.mjs";
import { readScreenChecks } from "../../.github/actions/screen-judge/scope.mjs";
import { checksDigest } from "../../.github/actions/screen-judge/verdict.mjs";
import { OBSERVATIONAL_STATUSES, OVERRIDES, SCREEN_JUDGE, WORKFLOW_PATH, basisChangedArtifact, gradedArtifactPrefix, isScreenFile, judgeRunName, screenJudgeStatus } from "./screen-judge-status.mjs";

const HEAD = "a".repeat(40);
const BASE = "c".repeat(40);
const ENFORCED = { enforced: true };
const graded = (body, attempt = 1) => ({ name: gradedArtifactPrefix(7, HEAD, attempt) + checksDigest(readScreenChecks(body)) + "-" + BASE, expired: false });
const run = overrides => ({ id: 70, run_attempt: 1, display_title: judgeRunName(7, HEAD), event: "workflow_dispatch", head_branch: "dev", path: WORKFLOW_PATH, status: "completed", conclusion: "success", ...overrides });

async function refusal({ files = [{ filename: "src/fsd/pages/billing/ui/billing-page.tsx", status: "modified" }], runs = [run()], override, config = ENFORCED, fail, artifacts = [graded("")], pull = {}, devFiles = [] } = {}) {
  const calls = [];
  const get = async suffix => {
    calls.push(suffix);
    if (fail?.(suffix)) throw new Error("GitHub API unavailable");
    if (suffix.startsWith("/pulls/7/files")) return suffix.endsWith("page=1") ? files : [];
    if (suffix === "/pulls/7") return { number: 7, created_at: "2026-12-20T00:00:00Z", body: "## Summary", ...pull };
    if (suffix.startsWith("/actions/workflows/screen-judge.yml/runs")) return { workflow_runs: runs };
    if (suffix.startsWith("/actions/runs/70/artifacts?")) return { artifacts };
    if (suffix.startsWith(`/compare/${BASE}...dev?`)) return { files: devFiles };
    throw new Error(`unexpected ${suffix}`);
  };
  const status = await screenJudgeStatus({ get, number: 7, head: HEAD, override, config });
  return { reason: status.refusal, override: status.override, devChanges: status.devChanges, calls };
}

test("the judge check is on, asks nothing when turned off and passes a pull request without screen files that was never judged", async () => {
  assert.equal(SCREEN_JUDGE.enforced, true);
  assert.deepEqual(await refusal({ config: { enforced: false }, override: "judge-wrong" }), { reason: null, override: null, devChanges: null, calls: [] });
  const files = [{ filename: "scripts/pr/index.mjs", status: "modified" }, { filename: "src/fsd/x.test.ts", status: "added" }];
  for (const runs of [[], [run({ display_title: judgeRunName(70, HEAD), conclusion: "failure" })]]) {
    const { reason, calls } = await refusal({ files, runs });
    assert.equal(reason, null);
    assert.deepEqual(calls, ["/pulls/7/files?per_page=100&page=1", "/pulls/7",
      "/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&created=%3E%3D2026-12-20T00%3A00%3A00Z&per_page=100&page=1"]);
  }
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
  for (const override of OVERRIDES.filter(reason => !["screen-wrong", "intent-changed"].includes(reason))) {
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

test("a pull request cannot leave a stop by dropping its screen scope, on the same head or with a new commit", async () => {
  const docs = [{ filename: "docs/x.md", status: "modified" }];
  const earlier = judgeRunName(7, "b".repeat(40));
  for (const stopped of [run({ conclusion: "failure" }), run({ conclusion: "failure", display_title: earlier })]) {
    assert.equal((await refusal({ files: docs, runs: [stopped] })).reason, "screen-judge-stopped");
    assert.deepEqual(await refusal({ files: docs, runs: [stopped], override: "not-capturable" }).then(({ reason, override }) => [reason, override]), [null, "not-capturable"]);
  }
  assert.equal((await refusal({ files: docs, runs: [run({ status: "in_progress", conclusion: null })] })).reason, "screen-judge-running");
  assert.equal((await refusal({ files: docs, runs: [run({ display_title: earlier }), run({ conclusion: "failure" })] })).reason, null);
  assert.equal((await refusal({ files: docs, runs: [run({ display_title: earlier })], artifacts: [] })).reason, null);
  const declared = { body: '## Screen checks\n\n### /billing\n- The page heading is exactly "Billing"\n' };
  assert.equal((await refusal({ files: docs, pull: declared, runs: [] })).reason, "screen-judge-missing");
  assert.equal((await refusal({ files: docs, pull: declared, runs: [run({ display_title: earlier })] })).reason, "screen-judge-missing");
  assert.equal((await refusal({ files: docs, pull: declared, artifacts: [graded(declared.body)] })).reason, null);
  const busy = Array.from({ length: 100 }, () => run({ display_title: judgeRunName(8, HEAD) }));
  assert.equal((await refusal({ files: docs, runs: busy })).reason, "screen-judge-unverified");
});

test("intent-changed passes only a stop that the judge itself recorded as a changed basis alone", async () => {
  const stopped = [run({ conclusion: "failure", run_attempt: 2 })];
  const recorded = { name: basisChangedArtifact(7, HEAD, 2), expired: false };
  const reason = options => refusal({ runs: stopped, override: "intent-changed", ...options }).then(result => result.reason);
  assert.equal(await reason({ artifacts: [recorded] }), null);
  for (const artifacts of [[], [{ ...recorded, expired: true }], [{ ...recorded, name: basisChangedArtifact(7, HEAD, 1) }],
    [{ ...recorded, name: basisChangedArtifact(7, "b".repeat(40), 2) }], "none"])
    assert.equal(await reason({ artifacts }), "screen-judge-intent-unproven");
  assert.equal(await reason({ fail: suffix => suffix.includes("/artifacts") }), "screen-judge-unverified");
  assert.equal(await reason({ runs: [run()] }), null);
});

test("an unreadable answer from GitHub is unverified, never a pass", async () => {
  assert.equal((await refusal({ fail: suffix => suffix.startsWith("/pulls") })).reason, "screen-judge-unverified");
  assert.equal((await refusal({ fail: suffix => suffix.includes("/runs") })).reason, "screen-judge-unverified");
  assert.equal((await refusal({ files: [{ filename: 7 }] })).reason, "screen-judge-unverified");
  for (const pull of [{ number: 8 }, { created_at: "soon" }, { body: 7 }]) assert.equal((await refusal({ pull })).reason, "screen-judge-unverified");
  assert.equal((await refusal({ runs: "none" })).reason, "screen-judge-unverified");
});

const ITEMS = '## Screen checks\n\n### /billing\n- The page heading is exactly "Billing"\n- [375] The plan note contains "Pro"\n';

test("a passed judgment counts only while the body keeps the items it graded", async () => {
  const artifacts = [graded(ITEMS)];
  const reordered = '## Summary\n\nNew words.\n\n## Screen checks\n\n### /billing\n- [375] The plan note contains "Pro"\n- The page heading is exactly "Billing"\n';
  for (const body of [ITEMS, reordered]) assert.equal((await refusal({ artifacts, pull: { body } })).reason, null, body);
  const edited = [ITEMS.replace('"Billing"', '"Plans"'), ITEMS.replace("[375] ", ""), ITEMS.replace("/billing", "/plans"), ITEMS + '- The note is exactly "New"\n', "## Summary\n\nNo screen change: none.", ITEMS + "- looks fine\n"];
  for (const body of edited) assert.equal((await refusal({ artifacts, pull: { body } })).reason, "screen-judge-checks-changed", body);
});

test("a passed judgment without one readable record of its own attempt does not count", async () => {
  const record = graded(ITEMS);
  for (const artifacts of [[], [{ ...record, expired: true }], [graded(ITEMS, 2)], [record, { ...record }], [{ ...record, name: record.name.slice(0, -1) }]]) {
    assert.equal((await refusal({ artifacts, pull: { body: ITEMS } })).reason, "screen-judge-checks-changed", JSON.stringify(artifacts));
  }
  assert.equal((await refusal({ artifacts: "none", pull: { body: ITEMS } })).reason, "screen-judge-unverified");
});

test("screen files that changed in dev after the judged capture are reported without refusing the merge", async () => {
  const page = { filename: "src/app/page.tsx", status: "modified" };
  const moved = { filename: "docs/old.md", previous_filename: "src/fsd/pages/billing/ui/plan.tsx", status: "renamed" };
  const unrelated = { filename: "docs/a.md", status: "added" };
  const changes = async options => { const { reason, devChanges } = await refusal(options); assert.equal(reason, null); return devChanges; };
  assert.equal(await changes({ devFiles: [unrelated] }), null);
  assert.deepEqual(await changes({ devFiles: [page, unrelated, moved] }), { since: BASE, files: ["src/app/page.tsx", "docs/old.md"], complete: true });
  assert.deepEqual(await changes({ devFiles: Array(300).fill(unrelated) }), { since: BASE, files: [], complete: false });
  assert.deepEqual(await changes({ devFiles: "none" }), { since: BASE, files: null, complete: false });
  assert.deepEqual(await changes({ fail: suffix => suffix.startsWith("/compare/") }), { since: BASE, files: null, complete: false });
});

test("the judge workflow uploads the graded items under the name complete looks for", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/screen-judge.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const name = gradedArtifactPrefix("${{ inputs.pr }}", "${{ inputs.head }}", "${{ github.run_attempt }}") + "${{ steps.graded.outputs.passed }}";
  assert.ok(workflow.includes(`          name: ${name}\n          path: \${{ runner.temp }}/screen-judge/graded.txt\n`));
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

test("the judge workflow uploads the changed-basis record under the name complete looks for", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/screen-judge.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const name = basisChangedArtifact("${{ inputs.pr }}", "${{ inputs.head }}", "${{ github.run_attempt }}");
  assert.ok(workflow.includes(`          name: ${name}\n          path: \${{ runner.temp }}/screen-judge/basis-changed.json\n          if-no-files-found: ignore\n`));
});
