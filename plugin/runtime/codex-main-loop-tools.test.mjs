import { runInNewContext } from "node:vm";
import { delegatedRoleInstructions, managedAcceptanceInstructions, managedImplementationInstructions, managedPlanInstructions, managedVerifyInstructions } from "./managed-main-loop.mjs";
import assert from "node:assert/strict";
import { RoleGitInputError, RoleGitPathMissingError } from "./role-git.mjs";
import { createRoleFiles, RoleFileInputError, RoleFileRevisionError, RolePathMissingError } from "./role-files.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { it } from "node:test";
import path from "node:path";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { Ajv } from "@modelcontextprotocol/server/validators/ajv";

const names = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition"];

it("forwards validation exactly once after the same verifier finishes an early handback", async t => {
  const f = await reviewFixture(t);
  const key = "K-1", planCommit = f.state.board.planCommit, verifierRunId = "verifier-1";
  const submit = () => f.tools.call("validation_record", { key, text: "Clean independent pass.", verifierRunId });
  const writes = () => f.calls.filter(call => call.name === "validation_record");
  for (const step of ["verify", "report"]) {
    f.state.next.planVerification = { state: "resume", planCommit, verifierRunId, step };
    const pending = await submit();
    assert.equal(pending.event, "review-required");
    assert.equal(pending.planVerification.verifierRunId, verifierRunId);
  }
  assert.equal(writes().length, 0);
  f.state.next.planVerification = { state: "recorded", planCommit, verifierRunId };
  assert.equal((await f.tools.call("validation_record", { key, text: "Unbound handback" })).event, "review-required");
  assert.equal((await f.tools.call("validation_record", { key, text: "Late handback", verifierRunId: "previous-run" })).event, "review-required");
  assert.equal(writes().length, 0);
  assert.equal((await f.verify()).event, "review-required");
  await submit();
  assert.deepEqual(writes().map(call => call.args.verifierRunId), [verifierRunId]);
  assert.equal(f.roles.length, 0);
});

it("binds a resumed review to its open server run", async t => {
  const f = await reviewFixture(t);
  f.state.next.planVerification = { state: "resume", planCommit: f.state.board.planCommit, verifierRunId: "verifier-1", step: "report" };
  await f.verify();
  assert.equal(f.roles.length, 1);
  assert.equal(f.roles[0][3].agentRunId, "verifier-1");
});
async function fixture(overrides = {}) {
  const controller = new AbortController(), calls = [], roles = [], commits = [], records = [];
  const root = path.resolve("test-resident-root"), scratch = path.resolve("test-resident-scratch");
  const state = { active: true, paused: false, policy: { commit: true, propose: false },
    next: { key: "K-1", action: "dispatch", agent: "dev", format: "slots-v1", entry: { runId: "p", entryId: "e", slotId: "plan" }, agentRunId: "a" },
    board: { status: "planning", planPath: "docs/plans/K-1.md", planCommit: "a".repeat(40) } };
  const guard = async ({ allowPaused = false } = {}) => {
    controller.signal.throwIfAborted();
    if (!state.active || (state.paused && !allowPaused)) throw new Error("Lease unavailable");
    return { policy: state.policy };
  };
  const context = { input: { binding: { root }, config: { project: { slug: "test-project" }, workspaces: [{ agent: "dev", path: "src" }], qa: { baseUrl: "http://127.0.0.1:3000" } } },
    files: { lock: path.join(root, ".git/harness/watch.lock.json") }, session: "session", branch: "fixture", scratch, fileBroker: {}, lifecycle: {}, signal: controller.signal, guard, record: event => records.push(event),
    commandBroker: { tools: [{ name: "role_file_write" }, { name: "role_file_read" }], call: async (name, args) => { calls.push({ name, args }); return {}; } } };
  const tools = await createMainLoopTools(context, {
    listTools: async () => [...names.map(name => ({ name })), { name: "gate_approve" }, { name: "agent_next" }],
    callTool: async (_input, name, args) => { calls.push({ name, args }); return name === "pipeline_next" ? state.next : name === "board_get" ? state.board : {}; },
    commitResidentArtifacts: input => { commits.push(input); return { commit: "b".repeat(40) }; },
    recordResidentRoleReport: input => { commits.push(input); return { commit: "b".repeat(40), path: "recorded-log" }; },
    verifierTarget: () => ({ targetCommit: "b".repeat(40), planCommit: "a".repeat(40) }),
    dispatchFreshRole: async (...args) => { roles.push(args); return { event: "completed", threadId: "fresh", done: true, receipt: { receipt: { runId: "a", revision: 1, stepId: "plan" } }, report: "evidence" }; },
    ...overrides,
  });
  return { tools, state, calls, roles, commits, records, controller, root, scratch };
}

async function reviewFixture(t, overrides = {}, parentAttempt) {
  const base = mkdtempSync(path.join(realpathSync.native(tmpdir()), "resident-plan-review-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "repo"), scratch = path.join(base, "scratch");
  mkdirSync(path.join(root, "docs/plans"), { recursive: true }); mkdirSync(scratch);
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q", "--initial-branch=fixture"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.test"); git("config", "core.autocrlf", "false");
  writeFileSync(path.join(root, "docs/plans/K-1.md"), "plan v1\n"); git("add", "."); git("commit", "-qm", "plan");
  mkdirSync(path.join(root, ".git/harness"));
  const calls = [], roles = [];
  const state = { policy: { commit: true, propose: false }, failTransition: false, failPlanSubmit: false,
    next: { key: "K-1", action: "dispatch", agent: "plan-verifier", format: "slots-v1", entry: { runId: "p", entryId: "e", slotId: "verify" } },
    board: { id: "item-1", status: "in_review", planPath: "docs/plans/K-1.md", planCommit: git("rev-parse", "HEAD"), reports: [],
      events: [{ id: "event-plan-1", from: "planning", to: "planning", note: "plan" }, { id: "event-enter-1", from: "planning", to: "in_review", note: null }] } };
  let plans = 1;
  const files = createRoleFiles({ ":root": "deny", [root]: "read", [scratch]: "write" }, "main-loop");
  t.after(() => files.close());
  const tools = await createMainLoopTools({ input: { binding: { root }, config: { project: { slug: "fixture" }, workspaces: [] } },
    files: { lock: path.join(root, ".git/harness/watch.lock.json") }, session: "session", branch: "fixture", scratch, fileBroker: files, commandBroker: files,
    lifecycle: {}, signal: new AbortController().signal, parentAttempt, managedVerify: Boolean(parentAttempt), guard: async () => ({ policy: state.policy }) }, {
    listTools: async () => names.map(name => ({ name })),
    callTool: async (_input, name, args) => {
      calls.push({ name, args });
      if (name === "pipeline_next") return state.next;
      if (name === "board_get") return state.board;
      if (name === "plan_submit" && state.failPlanSubmit) { state.failPlanSubmit = false; throw new Error("plan_submit unavailable"); }
      if (name === "plan_submit") { plans++; state.board = { ...state.board, planCommit: args.commit, events: [...state.board.events, { id: `event-plan-${plans}`, from: "in_review", to: "in_review", note: "plan" }] }; }
      if (name === "report_submit") state.board = { ...state.board, reports: [...state.board.reports, { actor: args.actor, path: args.path, commit: args.commit }] };
      if (name === "board_transition" && state.failTransition) { state.failTransition = false; throw new Error("transition unavailable"); }
      return {};
    },
    dispatchFreshRole: async (...args) => { roles.push(args); return { event: "done", threadId: `pass-${roles.length}`, done: true, receipt: { receipt: { runId: "v" } }, report: `Defect ${roles.length}: a boundary is untested.` }; },
    ...overrides,
  });
  const paths = ["Run every cited file and line"];
  const revise = (text, hash) => { const source = path.join(scratch, `plan-${text.length}.md`); writeFileSync(source, text);
    return tools.call("resident_plan_submit", { key: "K-1", source, expectedHash: hash ?? createHash("sha256").update(readFileSync(path.join(root, "docs/plans/K-1.md"))).digest("hex") }); };
  return { tools, state, calls, roles, root, scratch, git, paths, revise, verify: () => tools.call("resident_dispatch", { key: "K-1", requiredVerificationPaths: paths }) };
}

it("requires the read plan and current review round before acting on a managed decision", async t => {
  const f = await reviewFixture(t, {}, {});
  const args = { key: "K-1", planCommit: f.state.board.planCommit, decision: "request-verification", requiredVerificationPaths: f.paths };
  const decide = extra => f.tools.call("resident_review_decide", { ...args, ...extra });
  await assert.rejects(decide(), /Read the current plan/);
  await f.tools.call("resident_plan_review", { key: args.key });
  await assert.rejects(decide({ key: "K-2" }), /Read the current plan/);
  await assert.rejects(decide({ reason: "private" }), /exactly the fields/);
  await assert.rejects(decide({ verdict: null }), /Unknown review decision field/);
  await assert.rejects(decide({ requiredVerificationPaths: [] }), /nonempty/);
  f.state.board.events.push({ id: "another-plan-event", from: "in_review", to: "in_review", note: "plan" });
  await assert.rejects(decide(), /reviewed plan changed/);
  await assert.rejects(f.tools.call("resident_review_decide", { key: args.key, planCommit: args.planCommit, decision: "blocked",
    blocker: "missing-input", reason: "The source is unavailable." }), /reviewed plan changed/);
  assert.equal(f.roles.length, 0);
  assert.equal(f.calls.some(call => ["plan_submit", "board_transition"].includes(call.name)), false);
  await f.tools.call("resident_plan_review", { key: args.key });
  assert.equal((await decide()).done, true);
  assert.equal((await decide()).event, "review-required");
  assert.equal(f.roles.length, 1);
});

it("exposes the decision tool only to the managed verifier coordinator", async t => {
  const f = await reviewFixture(t);
  assert.ok(!f.tools.tools.some(tool => tool.name === "resident_review_decide"));
  await assert.rejects(f.tools.call("resident_review_decide", {}), /not available/);
});

it("gives the first review scratch guidance and records a missing required input without dispatching the verifier", async t => {
  const f = await reviewFixture(t, {}, {});
  const key = "K-1";
  const review = await f.tools.call("resident_plan_review", { key });
  for (const guide of [managedVerifyInstructions("codex", key), managedVerifyInstructions("claude", key), review.review.next]) {
    for (const term of ["role_command_exec", "STAGEKEEPER_ROLE_SCRATCH", "role_file_write", "revise-plan"]) assert.ok(guide.includes(term), term);
  }
  const pathToInput = path.join(f.root, "required-input.txt");
  await assert.rejects(f.tools.call("role_file_read", { path: pathToInput }), RolePathMissingError);
  const reason = "Required verification input required-input.txt is missing.";
  await f.tools.call("resident_review_decide", { key, planCommit: review.planCommit, decision: "blocked", blocker: "missing-input", reason });
  const transitions = f.calls.filter(call => call.name === "board_transition");
  assert.deepEqual(transitions.map(call => call.args.result), [reason]);
  assert.equal(transitions[0].args.to, "on_hold");
  assert.equal(f.roles.length, 0);
});

it("binds resident_git to the plan commit and the item's recorded report commits from board_get", async () => {
  const readers = [];
  const f = await fixture({ createRoleGit: options => { readers.push(options); return { call: async (name, query) => ({ name, query }) }; } });
  const report = { actor: "app-dev", path: "docs/agents/app-dev/K-1.md", commit: "c".repeat(40) };
  f.state.board = { ...f.state.board, reports: [report, { actor: "qa-verifier", path: "docs/qa/K-1.md", commit: "d".repeat(40) }] };

  const result = await f.tools.call("resident_git", { key: "K-1", operation: "show", ref: report.commit, paths: ["/fixture/docs/agents/app-dev/K-1.md"] });

  assert.deepEqual(result, { name: "role_git_read", query: { operation: "show", ref: report.commit, paths: ["/fixture/docs/agents/app-dev/K-1.md"] } });
  assert.equal(readers.length, 1);
  assert.equal(readers[0].planCommit, "a".repeat(40));
  assert.deepEqual(readers[0].reportCommits, [{ commit: report.commit, path: report.path }]);
  assert.ok(f.calls.some(call => call.name === "board_get" && call.args.key === "K-1"));
});

async function residentBridge(t, tools) {
  const events = [];
  let policyRefusals = 0;
  const bridge = await createMainLoopBridge(tools, new AbortController().signal, event => events.push(event), () => { policyRefusals++; });
  t.after(() => bridge.close());
  const rpc = async (method, params) => {
    const response = await fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    return response.json();
  };
  return { rpc, call: (args, name = "resident_git") => rpc("tools/call", { name, arguments: args }),
    refusals: () => events.filter(event => event.event === "tool-refused"), policyRefusals: () => policyRefusals };
}

it("advertises operation-specific resident Git inputs through tools/list", async t => {
  const f = await fixture();
  const bridge = await residentBridge(t, f.tools);
  const { result } = await bridge.rpc("tools/list");
  const { inputSchema } = result.tools.find(tool => tool.name === "resident_git");
  assert.equal(inputSchema.type, "object");
  assert.deepEqual(inputSchema.required, ["key", "operation"]);
  assert.equal(inputSchema.additionalProperties, false);
  const validate = new Ajv({ strict: true }).compile(inputSchema);
  const file = path.resolve("file.txt");
  const files = Array.from({ length: 51 }, (_, index) => path.resolve(`file-${index}.txt`));
  const head = { key: "K-1", operation: "head" };
  const show = { ...head, operation: "show", paths: [file] };
  const diff = { ...head, operation: "diff", paths: [file] };
  const status = { ...head, operation: "status", paths: [file] };
  for (const args of [head, show, { ...show, ref: "HEAD" }, { ...show, ref: "a".repeat(40) }, diff,
    { ...diff, paths: files.slice(0, 50), ref: "b".repeat(64) }, status, { ...status, paths: files.slice(0, 50) }]) {
    assert.equal(validate(args), true, JSON.stringify(args));
  }
  for (const args of [{ ...head, paths: [file] }, { ...head, ref: "HEAD" }, { ...head, operation: "show" },
    { ...show, paths: files.slice(0, 2) }, { ...head, operation: "diff" }, { ...head, operation: "status" }, { ...status, ref: "HEAD" },
    { ...head, paths: [] }, { ...head, paths: null }, { ...show, paths: [] }, { ...diff, paths: files }, { ...status, paths: files },
    { ...status, paths: [] }, { ...show, paths: file }, { ...show, paths: [1] }, { ...show, ref: null },
    { operation: "head" }, { key: "K-1" }, { ...head, operation: "log" }, { ...head, extra: true }]) {
    assert.equal(validate(args), false, JSON.stringify(args));
  }
});

const gitParameters = "Invalid scoped Git parameters. head accepts no paths or ref; show requires exactly one absolute file; diff/status require 1 through 50 absolute files; only show/diff accept ref. Correct the parameters within the existing scope.";

it("records the first resident Git input violation with a bounded reason and keeps the cycle usable", async t => {
  const f = await reviewFixture(t);
  const bridge = await residentBridge(t, f.tools);
  const marker = "PRIVATE_GIT_INPUT_CANARY";
  const head = { key: marker, operation: "head" };
  const file = path.join(f.root, marker);
  const files = Array(51).fill(file);
  const index = readFileSync(path.join(f.root, ".git/index"));
  const plan = path.join(f.root, f.state.board.planPath);
  const content = readFileSync(plan);
  const cases = [
    [{ operation: marker, paths: marker, ref: marker }, "invalid-operation"],
    [{ operation: "status", paths: marker, ref: marker }, "paths-type"],
    [{ paths: [file], ref: marker }, "head-path-count"],
    [{ ref: null }, "head-ref"],
    [{ operation: "show", paths: null, ref: marker }, "show-path-count"],
    [{ operation: "show", paths: [file, file] }, "show-path-count"],
    [{ operation: "diff" }, "diff-path-count"],
    [{ operation: "diff", paths: files }, "diff-path-count"],
    [{ operation: "status", paths: [], ref: marker }, "status-path-count"],
    [{ operation: "status", paths: files, ref: marker }, "status-path-count"],
    [{ operation: "status", paths: [file], ref: marker }, "status-ref"],
  ];
  for (const [args, gitInputReason] of cases) {
    assert.deepEqual((await bridge.call({ ...head, ...args })).error, { code: -32602, message: gitParameters });
    assert.deepEqual(bridge.refusals().at(-1), { event: "tool-refused", name: "resident_git", rpcCode: -32602, reason: gitParameters, gitInputReason });
  }
  assert.equal(bridge.refusals().length, cases.length);
  assert.doesNotMatch(JSON.stringify(bridge.refusals()), new RegExp(marker));
  assert.equal(bridge.policyRefusals(), 0);
  for (const args of [head, { ...head, paths: [] }, { ...head, paths: null }]) {
    const { result } = await bridge.call(args);
    assert.equal(JSON.parse(result.content[0].text).head, f.state.board.planCommit);
  }
  assert.equal(f.git("rev-parse", "HEAD"), f.state.board.planCommit);
  assert.deepEqual(readFileSync(path.join(f.root, ".git/index")), index);
  assert.deepEqual(readFileSync(plan), content);
});

it("adds no resident Git input reason for selection, absence or common argument errors", async t => {
  const f = await reviewFixture(t, {}, { client: "codex" });
  const bridge = await residentBridge(t, f.tools);
  const base = { key: "K-1", operation: "show" };
  assert.equal((await bridge.call({ ...base, paths: [path.join(f.root, f.state.board.planPath)], ref: "PRIVATE_REF" })).error.code, -32602);
  assert.equal((await bridge.call({ ...base, paths: [path.join(f.root, "missing.txt")] })).error.code, -32004);
  assert.equal((await bridge.call({ ...base, PRIVATE_FIELD: "PRIVATE_VALUE" })).error.code, -32000);
  assert.deepEqual(bridge.refusals().map(({ rpcCode, reason }) => [rpcCode, reason]), [
    [-32602, "Use HEAD, the approved plan commit, or the recorded report commit with its recorded path."],
    [-32004, new RoleGitPathMissingError().message],
    [-32000, "Unexpected main-loop arguments"],
  ]);
  assert.equal(bridge.refusals().every(event => !Object.hasOwn(event, "gitInputReason")), true);
  assert.doesNotMatch(JSON.stringify(bridge.refusals()), /PRIVATE_REF|PRIVATE_FIELD|PRIVATE_VALUE|missing\.txt/);
  assert.equal(bridge.policyRefusals(), 1);
  assert.equal((await bridge.call({ key: "K-1", operation: "head" })).error.code, -32000);
  assert.equal(bridge.refusals().length, 3);
});

it("trusts Git input reasons only from the runtime and only for resident_git", async t => {
  const f = await reviewFixture(t);
  let genuine;
  await assert.rejects(f.tools.call("resident_git", { key: "K-1", operation: "show" }), error => {
    genuine = error;
    return error instanceof RoleGitInputError;
  });
  const forged = Object.assign(new RoleGitInputError(genuine.message), { gitInputReason: "show-path-count" });
  const bridge = await residentBridge(t, { tools: [], call: async name => { throw name === "resident_git" ? forged : genuine; } });
  for (const name of ["resident_git", "role_git_read"]) {
    assert.deepEqual((await bridge.call({}, name)).error, { code: -32602, message: gitParameters });
  }
  assert.deepEqual(bridge.refusals(), ["resident_git", "role_git_read"].map(name => ({ event: "tool-refused", name, rpcCode: -32602, reason: gitParameters })));
});

it("reads a managed acceptance report from its recorded commit after HEAD advances", async t => {
  const f = await reviewFixture(t, {}, { client: "codex" });
  f.state.next = { key: "K-1", action: "accept", node: "accept" };
  f.state.board.status = "done";
  const report = "docs/agents/app-dev/K-1.md";
  const file = path.join(f.root, report);
  const plan = path.join(f.root, f.state.board.planPath);
  const show = (ref, target) => f.tools.call("resident_git", { key: "K-1", operation: "show", ref, paths: [target] });

  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "implementation evidence\n");
  f.git("add", report);
  f.git("commit", "-qm", "Record implementation evidence");
  const recorded = f.git("rev-parse", "HEAD");
  f.state.board.reports = [{ actor: "app-dev", path: report, commit: recorded }];
  writeFileSync(file, "newer working evidence\n");
  f.git("commit", "-qam", "Advance HEAD");
  const head = f.git("rev-parse", "HEAD");

  const historical = await show(recorded, file);
  assert.equal(historical.head, head);
  assert.equal(historical.ref, recorded);
  assert.equal(historical.output, "implementation evidence\n");
  await assert.rejects(show(recorded, plan), /Git report path differs/);
  assert.equal((await show(head, file)).output, "newer working evidence\n");
  assert.equal((await show(f.state.board.planCommit, plan)).output, "plan v1\n");
  await assert.rejects(show("b".repeat(40), file), RoleGitInputError);
  f.state.board.reports.push({ actor: "app-dev", path: report, commit: head });
  await assert.rejects(show(head, plan), /Git report path differs/);
  assert.equal((await show("HEAD", plan)).output, "plan v1\n");
});

it("records each finished plan-verifier pass and never verifies the same submitted plan twice", async t => {
  const f = await reviewFixture(t);

  const first = await f.verify();
  const repeat = await f.verify();
  await f.revise("plan v2\n");
  const second = await f.verify();

  assert.deepEqual(first.review, { passes: 1, limit: 3, currentPlanVerified: true, next: first.review.next });
  assert.equal(repeat.event, "review-required"); assert.match(repeat.reason, /already finished a pass/);
  assert.equal(second.review.passes, 2); assert.equal(f.roles.length, 2);
  assert.deepEqual(f.roles[1][3].requiredVerificationPaths, f.paths);
  const review = await f.tools.call("resident_plan_review", { key: "K-1" });
  assert.deepEqual(review.passes.map(pass => pass.report), ["Defect 1: a boundary is untested.", "Defect 2: a boundary is untested."]);
  assert.equal(f.git("status", "--porcelain"), "");
});

it("does not count an unfinished pass, so the same plan can be verified to completion", async t => {
  let finished = false;
  const f = await reviewFixture(t, { dispatchFreshRole: async () => { const done = finished; finished = true; return { event: done ? "done" : "paused", threadId: "pass", done, receipt: { receipt: { runId: "v" } }, report: "partial" }; } });

  const paused = await f.verify();
  const resumed = await f.verify();

  assert.equal(paused.review, undefined); assert.equal(resumed.review.passes, 1);
});

it("revises the plan only from scratch, commits that file alone and records it with plan_submit", async t => {
  const f = await reviewFixture(t), before = f.git("rev-parse", "HEAD");
  await f.verify();

  const outside = path.join(f.root, "docs/plans/K-1.md");
  await assert.rejects(f.tools.call("resident_plan_submit", { key: "K-1", source: outside, expectedHash: "0".repeat(64) }), RoleFileInputError);
  const unchanged = await f.revise("plan v1\n");
  const submitted = await f.revise("plan v2\n");

  assert.equal(unchanged.event, "review-required"); assert.match(unchanged.reason, /matches the submitted plan/);
  assert.equal(submitted.event, "submitted"); assert.equal(submitted.commit, f.git("rev-parse", "HEAD"));
  assert.equal(f.git("diff", "--name-only", before, "HEAD"), "docs/plans/K-1.md");
  assert.deepEqual(f.calls.filter(call => call.name === "plan_submit").map(call => call.args), [{ key: "K-1", path: "docs/plans/K-1.md", commit: submitted.commit }]);
  assert.equal(f.git("status", "--porcelain"), "");
});

it("submits an already committed revision after plan_submit failed instead of calling it unchanged", async t => {
  const f = await reviewFixture(t);
  await f.verify();
  f.state.failPlanSubmit = true;

  await assert.rejects(f.revise("plan v2\n"), /plan_submit unavailable/);
  const committed = f.git("rev-parse", "HEAD");
  const retried = await f.revise("plan v2\n");

  assert.equal(retried.event, "submitted"); assert.equal(retried.commit, committed);
  assert.equal(f.git("rev-parse", "HEAD"), committed); assert.equal(f.state.board.planCommit, committed);
  assert.equal(f.git("status", "--porcelain"), "");
});

it("stops plan edits after three finished passes and points to validation or a hold", async t => {
  const f = await reviewFixture(t);
  await f.verify(); await f.revise("plan v2\n"); await f.verify(); await f.revise("plan v3\n"); await f.verify();
  const head = f.git("rev-parse", "HEAD");

  const edit = await f.revise("plan v4 longer\n");
  const again = await f.verify();
  const review = await f.tools.call("resident_plan_review", { key: "K-1" });

  assert.equal(edit.event, "review-required"); assert.match(edit.reason, /Three independent passes/);
  assert.equal(again.event, "review-required"); assert.equal(f.roles.length, 3);
  assert.match(review.review.next, /no further plan edit.*validation_record.*board_transition/);
  assert.equal(f.git("rev-parse", "HEAD"), head); assert.equal(readFileSync(path.join(f.root, "docs/plans/K-1.md"), "utf8"), "plan v3\n");
});

it("starts a new count when the item left review or was proposed again", async t => {
  const f = await reviewFixture(t);
  await f.verify(); await f.revise("plan v2\n"); await f.verify(); await f.revise("plan v3\n"); await f.verify();

  f.state.board = { ...f.state.board, events: [...f.state.board.events, { id: "event-hold", from: "in_review", to: "on_hold" }, { id: "event-resume", from: "on_hold", to: "planning" },
    { id: "event-plan-9", from: "planning", to: "planning", note: "plan" }, { id: "event-enter-2", from: "planning", to: "in_review" }] };
  const resumed = await f.verify();
  f.state.board = { ...f.state.board, id: "item-2", events: [{ id: "event-plan-10", from: "planning", to: "planning", note: "plan" }, { id: "event-enter-3", from: "planning", to: "in_review" }] };
  const proposedAgain = await f.verify();

  assert.equal(resumed.review.passes, 1); assert.equal(proposedAgain.review.passes, 1);
});

it("commits and submits the round log once before a hold and clears the review", async t => {
  const f = await reviewFixture(t), hold = { key: "K-1", to: "on_hold", result: "Plan verification did not converge; see the round log." };
  await f.verify(); await f.revise("plan v2\n"); await f.verify();
  f.state.failTransition = true;

  await assert.rejects(f.tools.call("board_transition", hold), /transition unavailable/);
  await f.tools.call("board_transition", hold);

  const reports = f.calls.filter(call => call.name === "report_submit");
  assert.equal(reports.length, 1);
  assert.deepEqual(reports[0].args, { key: "K-1", actor: "main-loop", path: "docs/agents/main-loop/K-1.md", commit: f.git("rev-parse", "HEAD") });
  assert.equal(f.calls.filter(call => call.name === "board_transition").length, 2);
  const log = readFileSync(path.join(f.root, "docs/agents/main-loop/K-1.md"), "utf8");
  assert.match(log, /Pass 1 — plan [0-9a-f]{40}\n\nDefect 1/); assert.match(log, /Pass 2 — plan [0-9a-f]{40}\n\nDefect 2/);
  assert.equal(f.git("status", "--porcelain"), "");
  assert.equal((await f.tools.call("resident_plan_review", { key: "K-1" })).review.passes, 0);
});

it("answers review guidance and round-log writes at the verify node without closing the bridge", async t => {
  const f = await reviewFixture(t); let refusals = 0;
  await f.verify();
  const bridge = await createMainLoopBridge(f.tools, new AbortController().signal, () => {}, () => { refusals++; });
  t.after(() => bridge.close());
  const invoke = (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());

  const repeat = await invoke("resident_dispatch", { key: "K-1", requiredVerificationPaths: f.paths });
  const write = await invoke("role_file_write", { path: path.join(f.root, "docs/agents/main-loop/K-1.md"), content: "round notes", expectedHash: null });

  assert.equal(JSON.parse(repeat.result.content[0].text).event, "review-required");
  assert.deepEqual(JSON.parse(write.result.content[0].text).written, false);
  assert.equal(existsSync(path.join(f.root, "docs/agents/main-loop/K-1.md")), false);
  assert.equal(refusals, 0); assert.equal(f.roles.length, 1);
});

it("exposes only bounded main-loop tools and rejects owner, role cursor, identity and extra arguments", async () => {
  const f = await fixture();
  assert.equal(f.tools.tools.some(tool => ["gate_approve", "agent_next"].includes(tool.name)), false);
  for (const [name, args] of [["gate_approve", {}], ["agent_next", {}], ["project_get", { project: "other" }], ["project_get", { client: "claude" }],
    ["resident_dispatch", { key: "K-1", previousVerdict: "pass" }], ["resident_commit", { key: "K-1" }]]) await assert.rejects(f.tools.call(name, args));
  assert.equal(f.calls.length, 0);
});

it("parks only a current plan review and never grants owner transitions", async () => {
  const f = await fixture(), hold = { key: "K-1", to: "on_hold", result: "Plan verification stopped after three passes with defects." };
  const schema = f.tools.tools.find(value => value.name === "board_transition").inputSchema;
  assert.deepEqual(schema.properties.to.enum, ["on_hold"]); assert.equal(schema.properties.result.maxLength, 150);
  await assert.rejects(f.tools.call("board_transition", hold), /current plan-verifier/);
  f.state.next.agent = "plan-verifier"; f.state.board.status = "in_review";
  for (const args of [{ ...hold, to: "planning" }, { ...hold, to: "implementing" }, { ...hold, result: "" }, { ...hold, result: "x".repeat(151) }, { ...hold, actor: "human" }]) {
    await assert.rejects(f.tools.call("board_transition", args), /Only a bounded/);
  }
  assert.equal(f.calls.some(value => value.name === "board_transition"), false);
  await f.tools.call("board_transition", hold);
  assert.deepEqual(f.calls.at(-1), { name: "board_transition", args: hold });
  f.state.next = { action: "wait", on: "gate", key: "K-1" };
  await assert.rejects(f.tools.call("board_transition", hold), /current plan-verifier/);
  f.state.active = false;
  await assert.rejects(f.tools.call("board_transition", hold), /Lease unavailable/);
});

it("dispatches only the fresh current binding and never inherits a prior reviewer conclusion", async () => {
  const f = await fixture();
  const result = await f.tools.call("resident_dispatch", { key: "K-1" });
  assert.equal(result.threadId, "fresh"); assert.deepEqual(result.receipt, { runId: "a", revision: 1, stepId: "plan" });
  assert.deepEqual(f.roles[0][3].entry, f.state.next.entry); assert.equal(f.roles[0][3].agentRunId, "a");
  const diagnostic = { event: "role-tool-failed", agent: "dev", tool: "role_file_read", reason: "path-missing", systemCode: null };
  f.roles[0][4].record(diagnostic); assert.deepEqual(f.records, [diagnostic]);
  f.state.next = { ...f.state.next, agent: "plan-verifier" };
  await assert.rejects(f.tools.call("resident_dispatch", { key: "K-1" }), /requiredVerificationPaths/);
  await f.tools.call("resident_dispatch", { key: "K-1", requiredVerificationPaths: ["Run the exact test command and inspect its inputs"] });
  assert.deepEqual(f.roles[1][3].requiredVerificationPaths, ["Run the exact test command and inspect its inputs"]);
  f.state.next = { ...f.state.next, agent: "qa-verifier" };
  await assert.rejects(f.tools.call("resident_dispatch", { key: "K-1" }), /resident_qa_environment/);
  assert.equal(f.roles.length, 2);
});

it("macOS resident prepares implementation verification from the server target without carrying prior verdicts", { skip: process.platform !== "darwin" }, async () => {
  const f = await fixture(); f.state.next = { ...f.state.next, agent: "impl-verifier" };
  await f.tools.call("resident_dispatch", { key: "K-1" });
  assert.deepEqual(f.roles[0][3].implementation, { targetCommit: "b".repeat(40) });
  assert.equal(f.roles[0][3].agentKey, "K-1");
  assert.equal(f.roles[0][3].planCommit, "a".repeat(40));
  await assert.rejects(f.tools.call("resident_dispatch", { key: "K-1", previousVerdict: "pass" }), /Unexpected/);
});

it("corrects plan-only briefing arguments without interrupting the cycle or opening the wrong role", async () => {
  const f = await fixture(); let refusals = 0;
  const bridge = await createMainLoopBridge(f.tools, f.controller.signal, () => {}, () => { refusals++; });
  const invoke = args => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "resident_dispatch", arguments: args } }) }).then(response => response.json());
  try {
    const invalid = await invoke({ key: "K-1", requiredVerificationPaths: ["only a plan reviewer accepts this"] });
    assert.equal(invalid.error.code, -32602); assert.match(invalid.error.message, /current role is dev.*No role run started/);
    assert.equal(f.roles.length, 0); assert.equal(refusals, 0);
    assert.equal((await invoke({ key: "K-1", requiredVerificationPaths: null })).error, undefined);
    assert.equal(f.roles.length, 1); assert.equal(f.roles[0][3].requiredVerificationPaths, undefined);
    assert.equal(refusals, 0);
  } finally { await bridge.close(); }
});

it("commits a blocked verifier report and resumes only that same report run", { skip: process.platform !== "darwin" }, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "resident-verifier-handoff-"));
  t.after(() => rmSync(root, { recursive: true }));
  const git = args => execFileSync("git", ["-C", root, "-c", "user.name=Test", "-c", "user.email=test@test.invalid", ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  git(["init", "-q", "-b", "fixture"]); writeFileSync(path.join(root, "code.txt"), "unchanged"); git(["add", "."]); git(["commit", "-qm", "baseline"]);
  const baseline = git(["rev-parse", "HEAD"]), entry = { runId: "pipeline", entryId: "entry", slotId: "impl-verify" };
  const artifact = "docs/agents/impl-verifier/K-1.md", content = "Verification blocked; no pass is claimed.\n";
  let next = { key: "K-1", action: "dispatch", agent: "impl-verifier", format: "slots-v1", entry }, turns = 0;
  const board = { status: "done", planCommit: baseline, planPath: "plan.md" }, files = createRoleFiles({ ":root": "deny", [root]: "read" }, "main-loop");
  t.after(() => files.close());
  const tools = await createMainLoopTools({ input: { binding: { root }, config: { project: { slug: "fixture" }, workspaces: [] } }, files: {}, session: "session", branch: "fixture", scratch: root,
    fileBroker: files, commandBroker: files, lifecycle: {}, signal: new AbortController().signal,
    guard: async () => ({ policy: { commit: true, propose: false } }),
  }, {
    listTools: async () => names.map(name => ({ name })), callTool: async (_input, name) => name === "pipeline_next" ? next : board,
    verifierTarget: () => ({ targetCommit: baseline, planCommit: baseline }),
    dispatchFreshRole: async (_input, _files, _session, binding) => {
      turns++;
      if (turns === 1) {
        mkdirSync(path.dirname(path.join(root, artifact)), { recursive: true }); writeFileSync(path.join(root, artifact), content);
        next = { action: "wait", on: "handoff", key: "K-1", note: artifact, resume: { agent: "impl-verifier", key: "K-1", agentRunId: "same-run", format: "slots-v1", entry } };
        return { event: "paused", done: false, receipt: { step: "blocked-report", agentRunId: "same-run", receipt: { runId: "same-run", revision: 1, stepId: "blocked-report" } }, report: "blocked" };
      }
      assert.equal(binding.agentRunId, "same-run"); assert.equal(binding.commitHandoff.agentRunId, "same-run");
      assert.equal(binding.commitHandoff.path, artifact); assert.equal(git(["show", `${binding.commitHandoff.commit}:${artifact}`]), content.trim());
      next = { action: "wait", on: "impl-verify", key: "K-1" };
      return { event: "done", done: true, threadId: "report-continuation", receipt: { done: true }, report: "Blocked report recorded; verification not retried." };
    },
  });
  const result = await tools.call("resident_dispatch", { key: "K-1" });
  assert.equal(result.done, true); assert.equal(turns, 2); assert.equal(next.on, "impl-verify");
  assert.equal(git(["diff", "--name-only", baseline, "HEAD"]), artifact); assert.equal(git(["status", "--porcelain"]), "");
});

async function qaReportHandoffFixture(t, { managed = false, commitFailed = false, changed } = {}) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "resident-qa-handoff-"));
  t.after(() => rmSync(root, { recursive: true }));
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=Test", "-c", "user.email=test@test.invalid", ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q", "-b", "fixture"); writeFileSync(path.join(root, "code.txt"), "unchanged"); git("add", "."); git("commit", "-qm", "baseline");
  const baseline = git("rev-parse", "HEAD"), entry = { runId: "pipeline", entryId: "entry", slotId: "qa" }, key = "K-1";
  const artifact = `docs/agents/qa-verifier/${key}.md`, content = "Existing QA evidence\n";
  const receipt = { done: false, step: "blocked-report", agentRunId: "same-qa-run", entry, receipt: { runId: "same-qa-run", revision: 1, stepId: "blocked-report" } };
  const board = { id: "board-item", backlogItem: { key }, agent: "dev", status: "done", planCommit: baseline, planPath: `docs/plans/${key}.md`,
    reports: [{ actor: "dev", agentRunId: "impl-run", boardItemId: "board-item", path: `docs/agents/dev/${key}.md`, commit: baseline }] };
  const modelTarget = managed ? { service: "fixture" } : undefined;
  let next = { key, action: "dispatch", agent: "qa-verifier", format: "slots-v1", entry, modelTarget };
  const roles = [], roleOptions = [], received = [], controller = new AbortController();
  const files = createRoleFiles({ ":root": "deny", [root]: "read" }, "main-loop");
  t.after(() => files.close());
  const tools = await createMainLoopTools({ input: { binding: { root }, config: { project: { slug: "fixture" }, workspaces: [], qa: { baseUrl: "http://127.0.0.1:3000" } } },
    files: {}, session: "session", branch: "fixture", scratch: root, fileBroker: files, commandBroker: files, lifecycle: {}, signal: controller.signal,
    guard: async () => ({ policy: { commit: true, propose: false } }),
    recoverQaHandoff: async evidence => {
      received.push(evidence);
      assert.equal(git("show", `${evidence.committed.commit}:${artifact}`), content.trim());
      controller.abort();
      return { event: "qa-deferred", done: false };
    },
  }, {
    listTools: async () => names.map(name => ({ name })), callTool: async (_input, name) => name === "pipeline_next" ? next : board,
    ...(commitFailed ? { commitResidentArtifacts() { throw new Error("Fixture commit failed"); } } : {}),
    createQaBrowser: async () => ({ call: async () => ({ mcpResult: { content: [{ type: "text", text: `Build ${baseline}` }] } }), close: async () => {} }),
    verifierTarget: () => ({ targetCommit: baseline, planCommit: baseline }),
    dispatchFreshRole: async (_input, _files, _session, binding, options) => {
      roles.push(binding);
      roleOptions.push(options);
      if (binding.commitHandoff) return { event: "done", done: true, receipt: { done: true } };
      mkdirSync(path.dirname(path.join(root, artifact)), { recursive: true }); writeFileSync(path.join(root, artifact), content);
      next = { action: "wait", on: "handoff", key, note: artifact, resume: { agent: "qa-verifier", key, agentRunId: "same-qa-run", format: "slots-v1", entry, modelTarget, ...changed } };
      return { event: "paused", done: false, receipt };
    },
  });
  const observe = () => tools.call("resident_qa_environment", { key });
  const dispatch = () => tools.call("resident_dispatch", { key });
  return { observe, dispatch, roles, roleOptions, received, board, receipt, artifact, git, baseline, next: () => next };
}

it("uses the private continuation after committing the original QA role's handoff", async t => {
  const f = await qaReportHandoffFixture(t);
  assert.equal((await f.observe()).event, "ready");
  assert.equal((await f.dispatch()).event, "qa-deferred");
  assert.equal(f.roles.length, 1);
  assert.equal(f.received.length, 1);
  const [evidence] = f.received;
  assert.strictEqual(evidence.binding, f.roles[0]);
  assert.strictEqual(evidence.pending, f.next());
  assert.strictEqual(evidence.board, f.board);
  assert.strictEqual(evidence.receipt, f.receipt);
  assert.equal(evidence.committed.commit, f.git("rev-parse", "HEAD"));
  await assert.rejects(f.dispatch(), { name: "AbortError" });
  assert.equal(f.roles.length, 1);
});

it("preserves the existing managed QA continuation and starts no private recovery after a failed commit", async t => {
  const managed = await qaReportHandoffFixture(t, { managed: true }), failed = await qaReportHandoffFixture(t, { commitFailed: true });
  assert.equal((await managed.observe()).event, "ready");
  assert.equal((await managed.dispatch()).done, true);
  assert.equal(managed.roles.length, 2);
  assert.deepEqual(managed.roleOptions[0].qaInputs.plan, { path: managed.board.planPath, commit: managed.baseline });
  assert.deepEqual(managed.roleOptions[0].qaInputs.implementationReport, { path: "docs/agents/dev/K-1.md", commit: managed.baseline });
  assert.equal(managed.roleOptions[1].qaInputs, undefined);
  assert.equal(managed.received.length, 0);
  assert.equal((await failed.observe()).event, "ready");
  await assert.rejects(failed.dispatch(), /Fixture commit failed/);
  assert.equal(failed.roles.length, 1);
  assert.equal(failed.received.length, 0);
});

it("blocks a generic same-item continuation when the fresh QA role did not hand off the current receipt", async t => {
  const f = await qaReportHandoffFixture(t, { changed: { agentRunId: "other-qa-run" } });
  assert.equal((await f.observe()).event, "ready");
  await assert.rejects(f.dispatch(), /requires the original report binding/);
  assert.equal(f.git("rev-parse", "HEAD"), f.baseline);
  f.git("add", f.artifact); f.git("commit", "-qm", "owner committed evidence");
  await assert.rejects(f.dispatch(), /requires the original report binding/);
  assert.equal(f.roles.length, 1);
  assert.equal(f.received.length, 0);
});

for (const [name, changed] of [
  ["managed target", { modelTarget: { service: "fixture" } }],
  ["entry", { entry: { runId: "pipeline", entryId: "other", slotId: "qa" } }],
  ["role", { agent: "impl-verifier" }],
  ["template", { templateRelease: { id: "other" } }],
]) {
  it(`does not commit or dispatch when the QA handoff changes its ${name}`, async t => {
    const f = await qaReportHandoffFixture(t, { changed });
    assert.equal((await f.observe()).event, "ready");
    await assert.rejects(f.dispatch(), /requires the original report binding/);
    assert.equal(f.git("rev-parse", "HEAD"), f.baseline);
    assert.equal(f.received.length, 0);
    assert.equal(f.roles.length, 1);
  });
}

it("reports a controlled QA deferral without a general refusal or a second dispatch", async () => {
  const controller = new AbortController(), records = [];
  let calls = 0, refused = 0;
  const bridge = await createMainLoopBridge({ tools: [], call: async () => {
    calls++; controller.abort(); throw new Error("Fixture controlled deferral");
  } }, controller.signal, event => records.push(event), () => { refused++; }, () => controller.signal.aborted);
  const invoke = () => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "resident_dispatch", arguments: {} } }) }).then(response => response.json());
  try {
    const deferred = await invoke();
    assert.equal(JSON.parse(deferred.result?.content[0].text ?? "{}").event, "qa-deferred");
    assert.equal((await invoke()).error.code, -32000);
    assert.equal(records.some(record => record.event === "tool-refused"), false);
    assert.equal(refused, 0);
    assert.equal(calls, 1);
  } finally { await bridge.close(); }
});

it("resident QA requires an observed matching build and preserves explicit retry after failure", async () => {
  let text = "wrong build", closes = 0;
  const f = await fixture({ createQaBrowser: async () => ({ call: async () => ({ mcpResult: { content: [{ type: "text", text }] } }), close: async () => { closes++; } }) });
  f.state.next = { ...f.state.next, agent: "qa-verifier", entry: { ...f.state.next.entry, slotId: "qa" } };
  f.state.board = { ...f.state.board, id: "item", backlogItem: { key: "K-1" }, agent: "dev", status: "done",
    reports: [{ actor: "dev", agentRunId: "dev-run", boardItemId: "item", path: "docs/agents/dev/K-1.md", commit: "b".repeat(40) },
      { actor: "qa-verifier", path: "docs/agents/qa-verifier/K-1.md", qa: { verdict: "private earlier verdict" } }] };
  await assert.rejects(f.tools.call("resident_dispatch", { key: "K-1" }), /resident_qa_environment/);
  await assert.rejects(f.tools.call("resident_qa_environment", { key: "K-1", url: "https://production.invalid" }), /Unexpected/);
  const blocked = await f.tools.call("resident_qa_environment", { key: "K-1" });
  assert.equal(blocked.event, "blocked"); assert.equal(f.roles.length, 0);
  text = `- Page URL: http://127.0.0.1:3000\nBuild ${"b".repeat(40)}`;
  const observed = await f.tools.call("resident_qa_environment", { key: "K-1" });
  assert.equal(observed.event, "ready"); assert.equal(closes, 2);
  const priorCalls = f.calls.length;
  await f.tools.call("resident_dispatch", { key: "K-1" });
  assert.deepEqual(f.calls.slice(priorCalls).map(call => call.name), ["pipeline_next", "board_get"]);
  assert.equal(f.roles[0][3].qaBriefing.targetCommit, "b".repeat(40));
  assert.match(f.roles[0][3].qaBriefing.testBuildIdentity, /Observed.*Browser snapshot SHA-256/);
  assert.deepEqual(f.roles[0][4].qaInputs, {
    plan: { path: "docs/plans/K-1.md", commit: "a".repeat(40) },
    implementationReport: { path: "docs/agents/dev/K-1.md", commit: "b".repeat(40) },
    scenarioConflict: false,
  });
  f.state.next = { action: "wait", on: "qa", key: "K-1" };
  assert.equal((await f.tools.call("resident_dispatch", { key: "K-1" })).event, "waiting");
  assert.equal(f.roles.length, 1);
});

it("blocks new work, commits and remote calls after pause, ownership loss or cancellation", async () => {
  const f = await fixture();
  for (const change of [() => { f.state.paused = true; }, () => { f.state.paused = false; f.state.active = false; }, () => { f.state.active = true; f.controller.abort(); }]) {
    change(); const before = f.calls.length;
    for (const [name, args] of [["resident_dispatch", { key: "K-1" }], ["resident_commit", { key: "K-1", files: [] }], ["pipeline_next", {}]]) await assert.rejects(f.tools.call(name, args));
    assert.equal(f.calls.length, before);
  }
  assert.equal(f.roles.length, 0); assert.equal(f.commits.length, 0);
});

it("requires new-work permission for every project head even when an entry is supplied", async () => {
  for (const [agent, slotId] of [["work-assigner", "assign-work"], ["work-discoverer", "discover-work"], ["doc-auditor", "doc-audit"]]) {
    const head = { action: "dispatch", agent, entry: { runId: "project-run", entryId: "entry", slotId } };
    const f = await fixture({ callTool: async () => ({ head, items: [] }) });
    await assert.rejects(f.tools.call("resident_dispatch", {}), /New work is disabled/);
    assert.equal(f.roles.length, 0);
    f.state.policy.propose = true;
    await f.tools.call("resident_dispatch", {});
    assert.deepEqual(f.roles[0][3].entry, head.entry);
  }
});

it("checks the lease again after a remote response and before any dependent mutation", async () => {
  let state;
  const f = await fixture({ callTool: async (_input, name) => { if (name === "pipeline_next") state.active = false; return { action: "accept", key: "K-1" }; } });
  state = f.state;
  await assert.rejects(f.tools.call("resident_commit", { key: "K-1", files: [] }), /Lease/);
  assert.equal(f.commits.length, 0);
});

it("returns absence only for the bound managed acceptance output and preserves guarded writes", async t => {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "managed-acceptance-read-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const key = "ITEM-01", file = path.join(root, "docs/agents/main-loop", key + ".md");
  const files = createRoleFiles({ ":root": "deny", [root]: "read", [file]: "write" }, "main-loop");
  t.after(() => files.close());
  let next = { action: "accept", key };
  const makeTools = (managedAccept, commandBroker = files) => createMainLoopTools({
    input: { binding: { root } }, scratch: path.join(root, "scratch"), guard: async () => ({}), signal: new AbortController().signal,
    itemKey: key, managedAccept, commandBroker,
  }, { listTools: async () => names.map(name => ({ name })), callTool: async () => next });
  const managed = await makeTools(true);
  const read = (tools, target = file, options = {}) => tools.call("role_file_read", { path: target, ...options });
  assert.deepEqual(await read(managed), { path: file, exists: false, hash: null, text: "", startLine: 1, totalLines: 0, nextLine: null });
  assert.equal(existsSync(path.dirname(file)), false);
  await assert.rejects(read(managed, file, { maxLines: 0 }), RoleFileInputError);
  await assert.rejects(read(managed, path.join(path.dirname(file), "ITEM-02.md")), RolePathMissingError);
  await assert.rejects(read(managed, path.join(root, "docs/agents/app-dev", key + ".md")), RolePathMissingError);
  await assert.rejects(read(await makeTools(false)), RolePathMissingError);
  const denied = createRoleFiles({ ":root": "deny", [root]: "read", [file]: "deny" }, "main-loop");
  t.after(() => denied.close());
  await assert.rejects(read(await makeTools(true, denied)), /permission refused/);
  next = { action: "wait", key };
  await assert.rejects(read(managed), RolePathMissingError);
  next = { action: "accept", key: "OTHER-02" };
  await assert.rejects(read(managed), RolePathMissingError);
  next = { action: "accept", key };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "");
  await assert.rejects(managed.call("role_file_write", { path: file, content: "stale creation", expectedHash: null }), RoleFileRevisionError);
  const empty = await read(managed);
  assert.equal(empty.exists, true);
  assert.equal(empty.hash, createHash("sha256").update("").digest("hex"));
  await managed.call("role_file_write", { path: file, content: "first\nsecond", expectedHash: empty.hash });
  const page = await read(managed, file, { startLine: 2, maxLines: 1 });
  assert.equal(page.exists, true);
  assert.equal(page.text, "second");
  assert.equal(page.hash, createHash("sha256").update("first\nsecond").digest("hex"));
  assert.equal(Object.hasOwn(await read(await makeTools(false)), "exists"), false);
});

it("requires stored commit permission and fresh acceptance for report writes or acceptance results", async () => {
  const f = await fixture(); f.state.policy.commit = false;
  await assert.rejects(f.tools.call("resident_commit", { key: "K-1", files: [] }), /Commit permission/);
  await assert.rejects(f.tools.call("report_submit", { key: "K-1", actor: "dev" }), /Main-loop acceptance/);
  await assert.rejects(f.tools.call("acceptance_fail", { key: "K-1", checks: [3], note: "verification blocked" }), /Fresh acceptance/);
  await assert.rejects(f.tools.call("role_file_write", { path: path.join(f.root, "src/main.mjs"), content: "changed", expectedHash: null }), /acceptance report/);
  f.state.next = { action: "accept", key: "K-1" };
  await f.tools.call("role_file_write", { path: path.join(f.root, "docs/agents/main-loop/K-1.md"), content: "evidence", expectedHash: null });
  await f.tools.call("acceptance_fail", { key: "K-1", checks: [3], note: "verification blocked" });
  assert.equal(f.calls.at(-1).name, "acceptance_fail");
});

it("serializes actual HTTP calls, fences queued requests after abort and waits for in-flight cleanup", async () => {
  const controller = new AbortController(); let release, entered;
  const active = new Promise(resolve => { entered = resolve; }), completion = new Promise(resolve => { release = resolve; });
  let calls = 0, closed = false;
  const bridge = await createMainLoopBridge({ tools: [{ name: "bounded" }], call: async () => { calls++; entered(); await completion; return {}; } }, controller.signal);
  const invoke = id => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "bounded", arguments: {} } }) }).then(response => response.json()).catch(() => null);
  try {
    assert.equal((await fetch(bridge.url.replace(/\/mcp\/.+$/, "/mcp/wrong"), { method: "POST" })).status, 404);
    const first = invoke(1); await active; const second = invoke(2);
    controller.abort(); const closing = bridge.close().then(() => { closed = true; });
    await new Promise(resolve => setImmediate(resolve)); assert.equal(closed, false);
    release(); await closing; await Promise.all([first, second]);
    assert.equal(calls, 1); assert.equal(closed, true);
  } finally { release(); if (!closed) await bridge.close(); }
});

it("fences an already queued dispatch when a prior tool receives a policy refusal", async () => {
  let entered, release, calls = 0, refusals = 0;
  const active = new Promise(resolve => { entered = resolve; }), completion = new Promise(resolve => { release = resolve; });
  const bridge = await createMainLoopBridge({ tools: [], call: async () => { calls++; entered(); await completion; throw new Error("Only the current acceptance report may be written"); } },
    new AbortController().signal, () => {}, () => { refusals++; });
  const invoke = id => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: id === 1 ? "role_file_write" : "resident_dispatch", arguments: {} } }) }).then(response => response.json());
  try {
    const first = invoke(1); await active; const queued = invoke(2);
    release();
    assert.equal((await first).error.code, -32000);
    assert.equal((await queued).error.code, -32000);
    assert.equal((await invoke(3)).error.code, -32000);
    assert.equal(calls, 1); assert.equal(refusals, 1);
  } finally { release(); await bridge.close(); }
});

it("keeps the resident bridge usable after correctable Git input or a missing baseline file", async () => {
  let calls = 0, refusals = 0;
  const bridge = await createMainLoopBridge({ tools: [], call: async () => {
    calls++; if (calls === 1) throw new RoleGitInputError(); if (calls === 2) throw new RoleGitPathMissingError(); return { output: "verified" };
  } }, new AbortController().signal, () => {}, () => { refusals++; });
  const invoke = () => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "resident_git", arguments: {} } }) }).then(response => response.json());
  try {
    assert.equal((await invoke()).error.code, -32602); assert.equal((await invoke()).error.code, -32004);
    assert.match((await invoke()).result.content[0].text, /verified/); assert.equal(calls, 3); assert.equal(refusals, 0);
  } finally { await bridge.close(); }
});

it("recovers guarded file writes after hash errors without relaxing protected paths", async () => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "resident-write-conflict-"));
  const target = path.join(root, "report.md"), protectedFile = path.join(root, "protected.md");
  writeFileSync(protectedFile, "protected");
  const files = createRoleFiles({ ":root": "deny", [root]: "read", [target]: "write" }, "dev");
  let refusals = 0;
  const codes = [];
  const bridge = await createMainLoopBridge(files, new AbortController().signal, event => {
    if (event.event === "tool-refused") codes.push(event.rpcCode);
  }, () => { refusals++; });
  const invoke = (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
  try {
    assert.equal((await invoke("role_file_read", { path: target })).error.code, -32004);
    writeFileSync(target, "original");
    assert.equal((await invoke("role_file_write", { path: target, content: "overwrite", expectedHash: null })).error.code, -32005);
    assert.equal((await invoke("role_file_write", { path: target, content: "changed", expectedHash: "copied-incorrectly" })).error.code, -32602);
    assert.equal((await invoke("role_file_write", { path: target, content: "changed", expectedHash: "0".repeat(64) })).error.code, -32005);
    assert.equal(readFileSync(target, "utf8"), "original"); assert.equal(refusals, 0);
    const current = JSON.parse((await invoke("role_file_read", { path: target })).result.content[0].text);
    assert.equal((await invoke("role_file_write", { path: target, content: "changed", expectedHash: current.hash })).error, undefined);
    assert.equal(readFileSync(target, "utf8"), "changed");
    assert.equal((await invoke("role_file_write", { path: protectedFile, content: "forbidden", expectedHash: null })).error.code, -32000);
    assert.equal(readFileSync(protectedFile, "utf8"), "protected"); assert.equal(refusals, 1);
    assert.deepEqual(codes, [-32004, -32005, -32602, -32005, -32000]);
    assert.equal((await invoke("role_file_read", { path: target })).error.code, -32000);
  } finally { await bridge.close(); files.close(); }
});

it("the Codex delegation snippet calls the advertised tool once with the entry key only when present", async () => {
  const name = "mcp__harness__resident_dispatch";
  for (const key of [null, "ITEM-01"]) {
    const code = delegatedRoleInstructions("codex", key).split("\n").find(line => line.startsWith("const dispatch ="));
    assert.ok(code);
    const calls = [], outputs = [];
    await runInNewContext("(async () => {" + code + "})()", {
      ALL_TOOLS: [{ name: "other" }, { name }], tools: { [name]: async args => { calls.push(JSON.parse(JSON.stringify(args))); return "fixture-receipt"; } },
      text: output => outputs.push(output),
    }, { timeout: 1000 });
    assert.deepEqual(calls, [key ? { key } : {}]);
    assert.deepEqual(outputs, ["fixture-receipt"]);
  }
  assert.doesNotMatch(delegatedRoleInstructions("claude", null), /functions\.exec|ALL_TOOLS/);
});

for (const [slot, guide] of [["plan", managedPlanInstructions], ["implement", managedImplementationInstructions]]) {
  it(`dispatches the assigned developer with the current key for ${slot} and preserves the commit handoff`, async () => {
    const key = "FEAT-72";
    const codex = guide("codex", key);
    const code = codex.split("\n").find(line => line.startsWith("text(await tools."));
    assert.ok(code);
    const calls = [];
    await runInNewContext("(async () => {" + code + "})()", { text() {}, tools: {
      mcp__harness__resident_dispatch: async args => calls.push(JSON.parse(JSON.stringify(args))),
    } }, { timeout: 1000 });
    assert.deepEqual(calls, [{ key }]);
    const claude = guide("claude", key);
    assert.ok(claude.includes('resident_dispatch({"key":"FEAT-72"})'));
    assert.match(claude, /commit permission disabled, leave the handoff pending/);
    if (slot === "implement") assert.match(claude, /report and all its changed implementation and test files in one resident_commit/);
    assert.doesNotMatch(claude, /functions\.exec/);
  });
}

it("the managed verify handoff sends only the bound key and the selected checks to the independent role", async () => {
  const guide = managedVerifyInstructions("codex", "ITEM-01");
  const code = guide.split("\n").find(line => line.startsWith("text(await tools."));
  assert.ok(code);
  const selected = ["check module export", "check test detects an incorrect export"];
  const calls = [], outputs = [];
  const planCommit = "a".repeat(40);
  await runInNewContext("(async () => {" + code + "})()", { paths: selected, planCommit, tools: {
    mcp__harness__resident_review_decide: async args => { calls.push(JSON.parse(JSON.stringify(args))); return "independent-result"; },
  }, text: value => outputs.push(value) }, { timeout: 1000 });
  assert.deepEqual(calls, [{ key: "ITEM-01", planCommit, decision: "request-verification", requiredVerificationPaths: selected }]);
  assert.deepEqual(outputs, ["independent-result"]);
  assert.doesNotMatch(managedVerifyInstructions("claude", "ITEM-01"), /functions\.exec/);
});

it("gives the acceptance owner distinct calls to submit the committed report or record failed checks", async () => {
  const key = "FEAT-72", commit = "b".repeat(40), checks = [1, 3], note = "Unexpected file and failed test.";
  const guide = managedAcceptanceInstructions("codex", key);
  assert.match(guide, /confirmed permitted absolute directory/);
  assert.match(guide, /When preparing to write the acceptance report, skip listing or creating its parent/);
  assert.match(guide, /On all five passes, read your output report "docs\/agents\/main-loop\/FEAT-72\.md" with role_file_read using its absolute path\./);
  assert.match(guide, /Write the report only with write permission\. If exists is false, create the new report now with role_file_write and expectedHash:null\./);
  assert.match(guide, /If exists is true, append your observations to the existing text using its observed hash\./);
  assert.match(guide, /With commit permission, call resident_commit with the relative report path and the updated hash/);
  const snippets = guide.split("\n").filter(line => line.startsWith("text(await tools."));
  const calls = [];
  for (const code of snippets) await runInNewContext("(async () => {" + code + "})()", { text() {}, commit, checks, note, tools: {
    mcp__harness__backlog_list: async args => calls.push(["backlog_list", JSON.parse(JSON.stringify(args))]),
    mcp__harness__backlog_get: async args => calls.push(["backlog_get", JSON.parse(JSON.stringify(args))]),
    mcp__harness__report_submit: async args => calls.push(["report_submit", JSON.parse(JSON.stringify(args))]),
    mcp__harness__acceptance_fail: async args => calls.push(["acceptance_fail", JSON.parse(JSON.stringify(args))]),
  } }, { timeout: 1000 });
  assert.deepEqual(calls, [
    ["backlog_list", { includeRemoved: false }], ["backlog_get", { key }],
    ["report_submit", { key, actor: "main-loop", path: "docs/agents/main-loop/FEAT-72.md", commit }],
    ["acceptance_fail", { key, checks, note }],
  ]);
  const claude = managedAcceptanceInstructions("claude", key);
  assert.match(claude, /five acceptance checks yourself/);
  assert.match(claude, /coversCommittedChanges/);
  assert.ok(claude.includes('backlog_list({includeRemoved:false})') && claude.includes('backlog_get({key:"FEAT-72"})'));
  assert.doesNotMatch(claude, /functions\.exec/);
  assert.doesNotMatch(claude, /confirmed permitted absolute directory|Write the report only with write permission/);
  for (const other of [managedPlanInstructions, managedImplementationInstructions, managedVerifyInstructions]) {
    assert.doesNotMatch(other("codex", key), /confirmed permitted absolute directory/);
  }
});
