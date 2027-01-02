import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fixture } from "./testing/closeout-fixture.mjs";
import { context } from "./git-workspace.mjs";
import { inspectReadiness } from "./github-merge.mjs";
import { gradedArtifactPrefix } from "./screen-judge-status.mjs";
import { readScreenChecks } from "../../.github/actions/screen-judge/scope.mjs";
import { checksDigest } from "../../.github/actions/screen-judge/verdict.mjs";

test("GraphQL required-check discovery distinguishes no requirements from malformed or incomplete responses", async t => {
  const f = fixture(t), ctx = await context(f.root);
  const make = (nodes, hasNextPage = false, endCursor = null) => ({ status: 200, data: { data: { repository: { pullRequest: { number: 1, headRefOid: f.base,
    mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: null,
    commits: { nodes: [{ commit: { oid: f.base, statusCheckRollup: { contexts: { nodes, pageInfo: { hasNextPage, endCursor } } } } }] } } } } } });
  let calls = 0;
  ctx.ports.github = { request: async (method, route, body) => {
    assert.equal(method, "POST"); assert.equal(route, "graphql"); assert.equal(body.variables.number, 1); calls++;
    return make([{ __typename: "CheckRun", id: "one", isRequired: false, status: "COMPLETED", conclusion: "SUCCESS" }]);
  } };
  const none = await inspectReadiness(ctx, 1, f.base); assert.deepEqual(none.required, []); assert.equal(calls, 1);
  ctx.ports.github.request = async () => make([{ __typename: "CheckRun", id: "one", status: "COMPLETED", conclusion: "SUCCESS" }]);
  await assert.rejects(() => inspectReadiness(ctx, 1, f.base), { code: "required-checks-unverified" });
  calls = 0;
  ctx.ports.github.request = async () => { calls++; return make([{ __typename: "StatusContext", id: "id-" + calls, isRequired: true, state: "SUCCESS" }], true, "same-cursor"); };
  await assert.rejects(() => inspectReadiness(ctx, 1, f.base), { code: "required-checks-pagination" }); assert.equal(calls, 2);
  calls = 0;
  ctx.ports.github.request = async () => ++calls === 1
    ? make([{ __typename: "CheckRun", id: "a", isRequired: true, status: "COMPLETED", conclusion: "SUCCESS" }], true, "next")
    : make([{ __typename: "StatusContext", id: "b", isRequired: true, state: "PENDING" }]);
  const paginated = await inspectReadiness(ctx, 1, f.base);
  assert.deepEqual(paginated.required, [{ bucket: "pass" }, { bucket: "fail" }]); assert.equal(calls, 2);
});


test("PR binding, latest check failure, and non-clean readiness all forbid PUT", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head);
  const original = structuredClone(f.state.pr), ready = structuredClone(f.state.readiness);
  const cases = [
    () => { f.state.pr.head.repo.id = 99; },
    () => { f.state.pr.base.ref = "main"; },
    () => { f.state.pr.head.sha = f.base; },
    () => { f.state.pr.draft = true; },
    () => { delete f.state.pr.merged; },
    () => { f.state.readiness.mergeStateStatus = "BLOCKED"; },
    () => { f.state.readiness.reviewDecision = "REVIEW_REQUIRED"; },
    () => { f.state.readiness.required = [{ bucket: "pending" }]; },
  ];
  for (const setup of cases) {
    f.state.pr = structuredClone(original); f.state.readiness = structuredClone(ready); setup();
    const result = await f.run(f.effect(a, head)); assert.equal(result.exitCode, 2, JSON.stringify(result));
    assert.equal(f.state.puts, 0); assert.equal(fs.existsSync(a.path), true);
  }
  f.state.pr = original; f.state.readiness = ready;
  const good = { id: 5, run_number: 1, run_attempt: 1, head_sha: head, head_branch: a.branchName, head_repository: { id: 42 },
    path: ".github/workflows/check.yml", event: "pull_request", status: "completed", conclusion: "success",
    pull_requests: [{ number: 1, head: { sha: head, ref: a.branchName }, base: { ref: "dev" } }] };
  for (const bad of [{ ...good, id: 6, run_attempt: 2, conclusion: "failure" }, { ...good, id: 6, run_number: 2, status: "in_progress" },
    { ...good, id: 6, run_number: 2, pull_requests: [] }]) {
    f.state.checks = [good, bad];
    assert.equal((await f.run(f.effect(a, head))).exitCode, 2); assert.equal(f.state.puts, 0);
  }
});

test("a screen pull request merges only after its head's judge run succeeded or with the reason the user named", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head);
  f.state.files = [{ filename: "src/fsd/pages/billing/ui/billing-page.tsx", status: "modified" }];
  const missing = await f.run(f.effect(a, head));
  assert.deepEqual(missing.reasons, ["screen-judge-missing"], JSON.stringify(missing)); assert.equal(f.state.puts, 0);
  f.state.judgeRuns = [{ id: 7, display_title: "screen judge #1 " + head, event: "workflow_dispatch", head_branch: "dev",
    path: ".github/workflows/screen-judge.yml", status: "completed", conclusion: "failure" }];
  const stopped = await f.run(f.effect(missing, head));
  assert.deepEqual(stopped.reasons, ["screen-judge-stopped"], JSON.stringify(stopped)); assert.equal(f.state.puts, 0);
  const passed = await f.run(f.effect(stopped, head, "complete", { screenJudgeOverride: "judge-wrong" }));
  assert.equal(f.state.puts, 1, JSON.stringify(passed)); assert.equal(passed.screenJudgeOverride, "judge-wrong"); assert.equal(passed.merge.head, head);
});

test("inspect shows screen changes in dev before the merge and complete refuses items the judge did not grade", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head);
  const body = '## Screen checks\n\n### /billing\n- The page heading is exactly "Billing"\n', base = "c".repeat(40);
  f.state.files = [{ filename: "src/fsd/pages/billing/ui/billing-page.tsx", status: "modified" }];
  f.state.judgeRuns = [{ id: 7, run_attempt: 1, display_title: "screen judge #1 " + head, event: "workflow_dispatch", head_branch: "dev",
    path: ".github/workflows/screen-judge.yml", status: "completed", conclusion: "success" }];
  f.state.judgeArtifacts = [{ name: gradedArtifactPrefix(1, head, 1) + checksDigest(readScreenChecks(body)) + "-" + base, expired: false }];
  f.state.devFiles = [{ filename: "src/app/globals.css", status: "modified" }];
  const devChanges = { since: base, files: ["src/app/globals.css"], complete: true };
  f.state.pr.body = body.replace("Billing\"", "Plans\"");
  const edited = await f.run(f.effect(a, head));
  assert.deepEqual(edited.reasons, ["screen-judge-checks-changed"], JSON.stringify(edited)); assert.equal(f.state.puts, 0);
  f.state.pr.body = body;
  const seen = await f.run({ operation: "inspect", task: a.task, pr: 1, remote: true });
  assert.deepEqual(seen.remote.screenJudge, { refusal: null, override: null, devChanges }, JSON.stringify(seen));
  const merged = await f.run(f.effect(edited, head));
  assert.equal(f.state.puts, 1, JSON.stringify(merged)); assert.deepEqual(merged.screenJudgeDevChanges, devChanges);
});

test("lost merge response is recovered from exact PR and dev proof without a second PUT", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head); f.state.mode = "lost";
  const input = f.effect(a, head), result = await f.run(input);
  assert.equal(result.phase, "cleanup-pending", JSON.stringify(result)); assert.equal(f.state.puts, 1); assert.equal(result.merge.head, head);
  const again = await f.run(input); assert.equal(again.phase, "cleanup-pending"); assert.equal(f.state.puts, 1);
});

test("unknown PUT outcome stays pending on OPEN and recovery never retries it", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head); f.state.mode = "unknown";
  const input = f.effect(a, head), result = await f.run(input);
  assert.equal(result.phase, "merge-requested"); assert.equal(result.exitCode, 2); assert.equal(f.state.puts, 1);
  assert.equal((await f.run(input)).exitCode, 2); assert.equal(f.state.puts, 1);
  assert.equal((await f.run(f.effect(result, head))).exitCode, 2); assert.equal(f.state.puts, 1);
  const recovered = await f.run({ operation: "recover", task: a.task, owner: a.owner, expectedState: result.state });
  assert.equal(recovered.phase, "merge-requested"); assert.equal(f.state.puts, 1);
  f.mergeRemote();
  const merged = await f.run({ operation: "recover", task: a.task, owner: a.owner, expectedState: recovered.state });
  assert.equal(merged.phase, "merged", JSON.stringify(merged)); assert.equal(f.state.puts, 1); assert.equal(fs.existsSync(a.path), true);
});

test("definitive rejection permits only a fresh request ID with unchanged sealed head", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head); f.state.mode = "reject";
  const input = f.effect(a, head), rejected = await f.run(input);
  assert.deepEqual(rejected.reasons, ["merge-rejected"]); assert.equal(f.state.puts, 1);
  assert.equal((await f.run(input)).exitCode, 2); assert.equal(f.state.puts, 1);
  const resumed = await f.run({ operation: "resume", task: a.task, owner: a.owner, expectedState: rejected.state });
  assert.deepEqual(resumed.reasons, ["resume-not-authorized"]);
  f.state.mode = "merge";
  const retried = await f.run(f.effect(rejected, head)); assert.equal(retried.phase, "cleanup-pending", JSON.stringify(retried));
  assert.equal(f.state.puts, 2);
});

test("already merged PR bypasses readiness, closed-unmerged PR preserves task, and wrong dev proof preserves folder", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head);
  f.state.pr.state = "closed";
  assert.deepEqual((await f.run(f.effect(a, head))).reasons, ["closed-unmerged"]); assert.equal(f.state.puts, 0);
  f.state.pr.merged = true; f.state.pr.merge_commit_sha = head; f.state.readiness.mergeStateStatus = "UNKNOWN";
  const wrong = await f.run(f.effect(a, head)); assert.equal(wrong.exitCode, 2); assert.equal(fs.existsSync(a.path), true); assert.equal(f.state.puts, 0);
  f.mergeRemote();
  const recovered = await f.run(f.effect(wrong, head)); assert.equal(recovered.phase, "cleanup-pending", JSON.stringify(recovered)); assert.equal(f.state.puts, 0);
});

test("changes between readiness and request cannot merge stale source", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head);
  let reads = 0;
  f.state.mutate = () => { if (++reads === 2) fs.writeFileSync(path.join(a.path, "README.md"), "changed during readiness"); };
  const result = await f.run(f.effect(a, head));
  assert.equal(f.state.puts, 0, JSON.stringify(result));
  assert.equal(fs.readFileSync(path.join(a.path, "README.md"), "utf8"), "changed during readiness");
});

test("GraphQL readiness lists the non-required items that do not pass and marks the observational screen statuses", async t => {
  const f = fixture(t), ctx = await context(f.root);
  const status = (id, context, state, isRequired = false) => ({ __typename: "StatusContext", id, isRequired, state, context });
  ctx.ports.github = { request: async () => ({ status: 200, data: { data: { repository: { pullRequest: { number: 1, headRefOid: f.base,
    mergeable: "MERGEABLE", mergeStateStatus: "UNSTABLE", reviewDecision: null,
    commits: { nodes: [{ commit: { oid: f.base, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
      status("verdict", "stagekeeper/screen-verdict", "FAILURE"),
      status("rerun", "stagekeeper/screen-rerun-intent", "PENDING"),
      status("screens", "screens", "FAILURE"),
      status("language", "language", "SUCCESS"),
      { __typename: "StatusContext", id: "unnamed", isRequired: false, state: "ERROR" },
      { __typename: "CheckRun", id: "capture", isRequired: false, status: "IN_PROGRESS", conclusion: null },
      { __typename: "CheckRun", id: "skipped", isRequired: false, status: "COMPLETED", conclusion: "SKIPPED" },
      status("required-verdict", "stagekeeper/screen-verdict", "FAILURE", true),
    ] } } } }] } } } } } }) };
  const ready = await inspectReadiness(ctx, 1, f.base);
  assert.deepEqual(ready.required, [{ bucket: "fail" }]);
  assert.deepEqual(ready.optional, [{ observational: true }, { observational: true }, { observational: false }, { observational: false }, { observational: false }]);
});

test("an unstable PR merges only when every item that does not pass is an observational screen status", async t => {
  const f = fixture(t); await f.bootstrap(); const a = await f.create(), head = f.commit(a); f.pr(a, head);
  f.state.readiness.mergeStateStatus = "UNSTABLE";
  let previous = a;
  for (const optional of [undefined, [], [{ observational: false }], [{ observational: true }, { observational: false }]]) {
    f.state.readiness.optional = optional;
    const held = await f.run(f.effect(previous, head));
    assert.deepEqual(held.reasons, ["pr-not-ready"], JSON.stringify(held)); assert.equal(f.state.puts, 0);
    previous = held;
  }
  f.state.readiness.optional = [{ observational: true }, { observational: true }];
  const merged = await f.run(f.effect(previous, head));
  assert.equal(f.state.puts, 1, JSON.stringify(merged)); assert.equal(merged.merge.head, head);
});
