import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createCipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";
import { containsSecret } from "../client-init/client-init-smoke-steps.mjs";
import { auditCompletionRecorded } from "./audit-completion.mjs";
import { BACKLOG_ITEM, HANDOFF_LIMIT_MS, INDEPENDENT_CASES, RUNNER_WAIT_LIMIT_MS, SMOKE_SCENARIOS, caseResults, openTranscripts, planVerificationBounded, runFindings, sealTranscripts, smokeTriggerPaths, summarizePipeline, transcriptKey, waitVerdict, writeTranscripts } from "./pipeline-smoke-steps.mjs";

const line = value => JSON.stringify(value);

it("requires the one accepted audit for the smoke item's completed pipeline, even if the board already says done", () => {
  const terminal = { accepted: true, stepId: "report", outcome: "ok", receiptRevision: 1 };
  const audit = { pipelineRunId: "p", pipelineEntryId: "a", key: null, closedAt: new Date(), stepId: "report", revision: 2, steps: [terminal] };
  const pipeline = { id: "p", node: "doc-audit", closedAt: new Date() };
  const observed = { runId: "p", entryId: "a", slotId: "doc-audit" };
  assert.equal(auditCompletionRecorded(pipeline, [audit], 1, observed), true);
  assert.equal(auditCompletionRecorded(pipeline, [audit], 1, null), true);
  for (const runs of [[], [audit, audit], [audit, { ...audit, closedAt: null }], [{ ...audit, pipelineRunId: null, pipelineEntryId: null }],
    [{ ...audit, pipelineRunId: "other" }], [{ ...audit, pipelineEntryId: "other" }], [{ ...audit, closedAt: null }], [{ ...audit, steps: [] }],
    ...[{ accepted: false }, { outcome: "failed" }, { stepId: "start" }, { receiptRevision: 0 }].map(change => [{ ...audit, steps: [{ ...terminal, ...change }] }])]) {
    assert.equal(auditCompletionRecorded(pipeline, runs, 1, observed), false);
  }
  for (const count of [0, 2]) assert.equal(auditCompletionRecorded(pipeline, [audit], count, observed), false);
  assert.equal(auditCompletionRecorded({ ...pipeline, closedAt: null }, [audit], 1, observed), false);
});
const toolUse = (id, name) => line({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input: {} }] } });
const toolError = (id, content = "refused") => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content }] } });
const result = (turns, cost) => line({ type: "result", num_turns: turns, permission_denials: [], total_cost_usd: cost });
const sealRaw = (bundle, key) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify(bundle))), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
};

it("counts tool calls once across the run stream and the session transcripts", () => {
  const stream = [
    toolUse("t1", "mcp__harness__assignment_context"), toolError("t1"),
    toolUse("t2", "Bash"), toolError("t2"),
    toolUse("t3", "Agent"),
    line({ type: "user", message: { content: "plain prompt" } }),
    "not json",
    line({ type: "result", num_turns: 7, permission_denials: [{ tool_name: "Bash" }], total_cost_usd: 1.25, modelUsage: { "claude-opus-5-5": {}, "claude-sonnet-5-5": {} } }),
  ].join("\n");
  const transcript = [toolUse("t1", "mcp__harness__assignment_context"), toolError("t1"), toolUse("t4", "Task"), toolError("t4"), toolError("t9")].join("\n");
  const findings = runFindings([stream], [transcript]);
  assert.deepEqual(findings.harnessErrors, { assignment_context: 1 });
  assert.equal(findings.toolErrors, 4);
  assert.equal(findings.agentCalls, 2);
  assert.equal(findings.agentErrors, 1);
  assert.equal(findings.turns, 7);
  assert.equal(findings.denials, 1);
  assert.equal(findings.costUsd, 1.25);
  assert.deepEqual([...findings.models].sort(), ["claude-opus-5-5", "claude-sonnet-5-5"]);
});

it("adds turns, denials and cost over several runs", () => {
  const first = runFindings([result(3, 0.5)]);
  const second = runFindings([result(4, 0.25)]);
  const both = runFindings([result(3, 0.5), result(4, 0.25)]);
  assert.equal(both.turns, first.turns + second.turns);
  assert.equal(both.denials, first.denials + second.denials);
  assert.ok(Math.abs(both.costUsd - (first.costUsd + second.costUsd)) < 1e-9);
});

it("counts a session's cumulative cost and repeated denials once when the session reports several results", () => {
  const sessionResult = (turns, cost, denials) => line({ type: "result", session_id: "s1", num_turns: turns, permission_denials: denials, total_cost_usd: cost });
  const firstRun = [sessionResult(6, 0.75, [{ tool_use_id: "d1" }]), sessionResult(4, 1.5, [{ tool_use_id: "d1" }])].join("\n");
  const resumedRun = sessionResult(3, 1.5, [{ tool_use_id: "d1" }, { tool_use_id: "d2" }]);
  const otherSession = line({ type: "result", session_id: "s2", num_turns: 2, permission_denials: [{ tool_use_id: "d1" }], total_cost_usd: 0.25 });

  const findings = runFindings([firstRun, resumedRun, otherSession]);

  assert.equal(findings.costUsd, 1.75);
  assert.equal(findings.denials, 3);
  assert.equal(findings.turns, 15);
});

it("counts a harness call that Claude Code refused before its schema loaded apart from server refusals", () => {
  const unloaded = "Input validation error: Invalid arguments for tool validation_record: text: Invalid input: expected string, received undefined\nThis tool's input schema was not in your prompt when you called it.";
  const stream = [
    toolUse("t1", "mcp__harness__validation_record"), toolError("t1", unloaded),
    toolUse("t2", "mcp__harness__validation_record"), toolError("t2", JSON.stringify({ error: "validation: must be 150 characters or fewer (got 157; cut at least 7)" })),
    toolUse("t3", "mcp__harness__report_submit"), toolError("t3", [{ type: "text", text: unloaded }]),
    toolUse("t4", "mcp__harness__report_submit"), toolError("t4", "Input validation error: Invalid arguments for tool report_submit: path: Required"),
  ].join("\n");

  const findings = runFindings([stream]);

  assert.deepEqual(findings.harnessErrors, { validation_record: 1, report_submit: 1 });
  assert.deepEqual(findings.schemaNotLoaded, { validation_record: 1, report_submit: 1 });
  assert.equal(findings.toolErrors, 4);
});

it("keeps only allowlisted values in the public summary", () => {
  const token = `hu_${"a".repeat(43)}`;
  const summary = summarizePipeline({
    os: "win32-x64", pluginCommit: "a".repeat(40), templatesCommit: "main", permission: "auto", runnerState: "idle", waitReason: "free text",
    steps: [{ step: "item-done", result: "pass" }, { step: `leak ${token}`, result: "pass" }],
    runs: ["done: 12 turns, 0 denied", `model said ${token}`, "limited: Claude usage limit until 2026-11-10T09:21Z", "limited: resets 6:20pm"],
    findings: { turns: 12, denials: 0, toolErrors: 5, agentCalls: 6, agentErrors: 0, costUsd: 3.456, models: ["claude-opus-5-5", "gpt-5"], harnessErrors: { assignment_context: 1, "Free Text": 2 }, schemaNotLoaded: { validation_record: 1, "Free Text": 3, report_submit: 0 } },
    stepRefusals: 0, minutesToDone: 31, sealed: true, seconds: 2400,
  });
  assert.equal(containsSecret(JSON.stringify(summary), token), false);
  assert.equal(summary.pluginCommit, "a".repeat(40));
  assert.equal(summary.templatesCommit, undefined);
  assert.equal(summary.runnerState, "idle");
  assert.equal(summary.waitReason, undefined);
  assert.deepEqual(summary.steps, [{ step: "item-done", result: "pass" }]);
  assert.deepEqual(summary.runs, ["done: 12 turns, 0 denied", "limited: Claude usage limit until 2026-11-10T09:21Z"]);
  assert.deepEqual(summary.models, ["claude-opus-5-5"]);
  assert.deepEqual(summary.harnessErrors, { assignment_context: 1 });
  assert.deepEqual(summary.schemaNotLoaded, { validation_record: 1 });
  assert.equal(summary.toolErrors, undefined);
  assert.equal(summary.agentCalls, 6);
  assert.equal(summary.stepRefusals, 0);
  assert.ok(Math.abs(summary.costUsd - 3.456) < 0.01);
  assert.equal(summary.result, "pass");
  assert.equal(summarizePipeline({ failure: "item-gated" }).result, "fail");
  assert.equal(summarizePipeline({ minutesToDone: -1 }).minutesToDone, undefined);
});

it("carries the client and its versions into the pipeline summary only when they are well formed", () => {
  const summary = summarizePipeline({ client: "claude", os: "win32-x64", clientVersion: "2.1.322", osVersion: "10.0.20348", pluginVersion: "0.6.14" });
  assert.deepEqual(
    { client: summary.client, clientVersion: summary.clientVersion, osVersion: summary.osVersion, pluginVersion: summary.pluginVersion },
    { client: "claude", clientVersion: "2.1.322", osVersion: "10.0.20348", pluginVersion: "0.6.14" },
  );

  const dropped = summarizePipeline({ client: "someone else", clientVersion: "2.1", osVersion: "Windows Server 2022", pluginVersion: "0.6.14-rc1" });
  assert.deepEqual(Object.keys(dropped), ["result"]);
});

it("opens sealed transcripts only with the same key, an untouched file and safe names", () => {
  const key = randomBytes(32);
  const files = { "runs/20261102T000000000Z.jsonl": `${line({ type: "result" })}\n`, "background.log": "runner started\n" };
  const sealed = sealTranscripts(files, key);
  assert.deepEqual(openTranscripts(sealed, key), files);
  assert.deepEqual(openTranscripts(sealRaw({ version: 1, files }, key), key), files);
  assert.equal(sealed.includes(Buffer.from("runner started")), false);
  assert.throws(() => openTranscripts(sealed, randomBytes(32)));
  const tampered = Buffer.from(sealed);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => openTranscripts(tampered, key));
  assert.throws(() => openTranscripts(sealed.subarray(0, 20), key));
  assert.throws(() => openTranscripts(sealRaw({ version: 1, files: { "../outside.txt": "x" } }, key), key));
  assert.throws(() => openTranscripts(sealRaw({ version: 2, files: {} }, key), key));
  assert.throws(() => sealTranscripts(files, randomBytes(16)));
  assert.throws(() => sealTranscripts({ "../outside.txt": "x" }, key));
});

it("reads a base64 key of exactly 32 bytes", () => {
  const key = randomBytes(32);
  assert.deepEqual(transcriptKey(`${key.toString("base64")}\r\n`), key);
  assert.throws(() => transcriptKey(randomBytes(16).toString("base64")));
  assert.throws(() => transcriptKey(undefined));
});

it("writes opened transcripts only into a new directory", t => {
  const root = mkdtempSync(join(tmpdir(), "pipeline-transcripts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = join(root, "opened");
  writeTranscripts({ "runs/a.jsonl": "x\n", "background.log": "y\n" }, out);
  assert.equal(readFileSync(join(out, "runs", "a.jsonl"), "utf8"), "x\n");
  assert.equal(readFileSync(join(out, "background.log"), "utf8"), "y\n");
  assert.throws(() => writeTranscripts({ "b.log": "z" }, out));
  assert.throws(() => writeTranscripts({ "../escape.log": "z" }, join(root, "other")));
  assert.equal(existsSync(join(root, "other")), false);
  assert.equal(existsSync(join(root, "escape.log")), false);
});

it("opens a bundle sealed by the CVO1 CLI contract from another directory", t => {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), "stagekeeper-bundle-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../open-pipeline-transcripts.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
  const sealed = Buffer.from("khC5ikf9JF2j9VKGJMk8oebFYwda2ZAS7HRMXuhl0veuTWK6LVEGBzVtOjKqTH1Md3ojD7Lvc7+kOcfAir2+4iQblnKbZSgCpOMKyse2aebDUXv4DKtrrU4C4nR+5zCmRKrgug==", "base64");
  writeFileSync(join(root, "sealed"), sealed);
  writeFileSync(join(root, "key"), Buffer.alloc(32, 7).toString("base64"));
  const open = out => run("--key-file", "key", "--in", "sealed", "--out", out);
  assert.equal(open("opened").status, 0);
  assert.equal(open("opened").status, 1);
  assert.equal(readFileSync(join(root, "opened/run/a.txt"), "utf8"), "CVO2 fixture\n");
  sealed[sealed.length - 1] ^= 1;
  writeFileSync(join(root, "sealed"), sealed);
  assert.equal(open("damaged").status, 1);
  assert.equal(existsSync(join(root, "damaged")), false);
  assert.equal(run("--unknown").status, 2);
});

const slugReference = (text, maxWords, { separator = /\s+/, limit = maxWords } = {}) => {
  if (!Number.isInteger(maxWords) || maxWords < 1) throw new RangeError("maxWords must be a positive integer");
  return text.trim().split(separator).slice(0, limit).join(" ").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
};

it("judges slugWords against the backlog request", () => {
  const reference = slugReference;
  const emptyTextFirst = (text, maxWords) => (text.trim() === "" ? "" : reference(text, maxWords));
  assert.deepEqual(caseResults(reference), INDEPENDENT_CASES.map(() => true));
  assert.ok(caseResults(() => "one-two").includes(false));
  assert.ok(caseResults(emptyTextFirst).includes(false));
  for (const coerce of [limit => limit | 0, limit => limit >>> 0]) {
    assert.ok(caseResults((text, limit) => reference(text, limit, { limit: coerce(limit) })).includes(false), "lost a positive limit at the 32-bit boundary");
  }
  assert.ok(caseResults((text, limit) => reference(text, limit, { separator: /[^\S\u2028]+/ })).includes(false), "omitted a JavaScript line separator");
  assert.ok(caseResults((text, limit) => reference(text, limit, { separator: /[^\S\u1680]+/ })).includes(false), "omitted U+1680 between words");
  assert.deepEqual(caseResults(() => { throw new TypeError("wrong"); }), INDEPENDENT_CASES.map(() => false));
  assert.match(BACKLOG_ITEM.source, /RangeError/);
  assert.match(BACKLOG_ITEM.source, /even when text is empty/);
  assert.ok(BACKLOG_ITEM.source.includes("U+2028") && BACKLOG_ITEM.source.includes("2**32"));
});

it("gives the plan and the independent slug check all 25 JavaScript whitespace inputs", () => {
  const { files, item, cases } = SMOKE_SCENARIOS.slug;
  const fixture = "fixtures/javascript-whitespace.json";
  const expected = [];
  for (let codePoint = 0; codePoint <= 0x10ffff; codePoint++) {
    if (/^\s$/u.test(String.fromCodePoint(codePoint))) expected.push(codePoint);
  }
  assert.equal(expected.length, 25);
  const codePoints = JSON.parse(files[fixture]);
  assert.deepEqual(codePoints, expected);
  assert.ok(item.source.includes(fixture));
  const loop = item.source.match(/```js\n([\s\S]+?)\n```/);
  assert.ok(loop, "the backlog request must supply the executable loop to the planner");
  const observed = [];
  runInNewContext(loop[1], { codePoints, assert, slugWords(text, limit) {
    observed.push(text);
    assert.equal(limit, 1);
    return text.split(/\s+/u)[0];
  } }, { timeout: 1000 });
  const inputs = expected.map(cp => "one" + String.fromCodePoint(cp) + "two");
  assert.deepEqual(observed, inputs);
  assert.throws(() => runInNewContext(loop[1], {
    codePoints, assert, slugWords: text => text.split(/[^\S\u1680]+/u)[0],
  }, { timeout: 1000 }), { code: "ERR_ASSERTION" });
  for (const input of inputs) {
    assert.ok(cases.some(({ args, returns }) => args[0] === input && args[1] === 1 && returns === "one"),
      "missing independent case for " + JSON.stringify(input));
  }
});

it("catches split whitespace runs and capped word counts in the plan and independent slug checks", () => {
  const { files, item, cases } = SMOKE_SCENARIOS.slug;
  const codePoints = JSON.parse(files["fixtures/javascript-whitespace.json"]);
  const examples = [...item.source.matchAll(/```js\n([\s\S]+?)\n```/g)].map(match => match[1]).join("\n");
  const checkPlan = slugWords => runInNewContext(examples, { codePoints, assert, slugWords }, { timeout: 1000 });
  checkPlan(slugReference);
  for (const [description, mutant] of [
    ["splitting a whitespace run into empty words", (text, limit) => slugReference(text, limit, { separator: /\s/ })],
    ["silently limiting output to 1,000 words", (text, limit) => slugReference(text, limit, { limit: Math.min(limit, 1000) })],
  ]) {
    assert.throws(() => checkPlan(mutant), { code: "ERR_ASSERTION" }, description);
    assert.ok(caseResults(mutant, cases).includes(false), description);
  }
});

it("the truncate scenario replays the request whose plan check never converged and judges truncate independently", () => {
  const scenario = SMOKE_SCENARIOS.truncate;
  assert.equal(scenario.module, "src/text.mjs");
  assert.equal(scenario.exportName, "truncate");
  assert.match(scenario.item.source, /^Callers need to shorten long strings for one-line previews\. Add truncate\(value, maxLength\) to src\/text\.mjs/);
  assert.match(scenario.files["src/text.mjs"], /export function wordCount/);
  const reference = (value, maxLength) => {
    if (typeof value !== "string" || !Number.isInteger(maxLength) || maxLength < 1) throw new TypeError("invalid");
    return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`;
  };
  assert.deepEqual(caseResults(reference, scenario.cases), scenario.cases.map(() => true));
  assert.ok(caseResults((value, maxLength) => value.slice(0, maxLength), scenario.cases).includes(false));
  assert.ok(caseResults((value, maxLength) => (value.length <= maxLength ? value : `${value.slice(0, maxLength)}…`), scenario.cases).includes(false));
  assert.ok(caseResults((value, maxLength) => { if (maxLength < 1) throw new RangeError("invalid"); return reference(value, maxLength); }, scenario.cases).includes(false));
  assert.equal(SMOKE_SCENARIOS.slug.cases, INDEPENDENT_CASES);
  assert.equal(SMOKE_SCENARIOS.slug.item, BACKLOG_ITEM);
});

it("bounds plan verification at the stop rule's three independent passes", () => {
  assert.equal(planVerificationBounded(1), true);
  assert.equal(planVerificationBounded(3), true);
  assert.equal(planVerificationBounded(0), false);
  assert.equal(planVerificationBounded(4), false);
  const summary = summarizePipeline({ scenario: "truncate", planVerifierPasses: 2 });
  assert.equal(summary.scenario, "truncate");
  assert.equal(summary.planVerifierPasses, 2);
  assert.equal(summarizePipeline({ scenario: "other" }).scenario, undefined);
  assert.equal(summarizePipeline({ planVerifierPasses: 1.5 }).planVerifierPasses, undefined);
});

it("ends the wait on completion and fails early on states an unattended run cannot leave", () => {
  const base = { next: { action: "dispatch" }, boardStatus: "implementing", runner: { running: true, state: "working" }, waitingMs: 0, now: 0, deadline: 1, timeoutStep: "item-done" };
  assert.deepEqual(waitVerdict(base), { verdict: "wait" });
  assert.deepEqual(waitVerdict({ ...base, next: { action: "done" }, now: 1 }), { verdict: "done" });
  assert.deepEqual(waitVerdict({ ...base, boardStatus: "on_hold" }), { verdict: "fail", step: "item-held" });
  for (const [on, step] of [["gate", "item-gated"], ["acceptance", "acceptance-failed"], ["impl-verify", "impl-verify-failed"], ["qa", "qa-failed"], ["cap", "usage-cap"]]) {
    assert.deepEqual(waitVerdict({ ...base, next: { action: "wait", on } }), { verdict: "fail", step });
  }
  assert.deepEqual(waitVerdict({ ...base, next: { action: "wait", on: "unknown" } }), { verdict: "wait" });
  assert.deepEqual(waitVerdict({ ...base, runner: { running: false, state: "stopped" } }), { verdict: "fail", step: "runner-ended" });
  assert.deepEqual(waitVerdict({ ...base, runner: { running: true, state: "idle", limitedUntil: "2026-11-10T09:21:00.000Z" } }),
    { verdict: "fail", step: "claude-usage-limit" });
  assert.deepEqual(waitVerdict({ ...base, runner: { running: true, state: "idle", limitedUntil: null } }), { verdict: "wait" });
  assert.deepEqual(waitVerdict({ ...base, runner: { running: true, state: "waiting" }, waitingMs: RUNNER_WAIT_LIMIT_MS }), { verdict: "fail", step: "runner-waiting" });
  assert.deepEqual(waitVerdict({ ...base, runner: { running: true, state: "waiting" }, waitingMs: RUNNER_WAIT_LIMIT_MS - 1 }), { verdict: "wait" });
  assert.deepEqual(waitVerdict({ ...base, next: null, now: 1, timeoutStep: "item-assigned" }), { verdict: "fail", step: "item-assigned" });
});

it("gives the main loop time to commit a handed-off file and fails a handoff that outlasts the limit", () => {
  const handoff = { next: { action: "wait", on: "handoff" }, boardStatus: "implementing", runner: { running: true, state: "working" }, waitingMs: 0, now: 0, deadline: 1, timeoutStep: "item-done" };
  assert.deepEqual(waitVerdict(handoff), { verdict: "wait" });
  assert.deepEqual(waitVerdict({ ...handoff, handoffMs: HANDOFF_LIMIT_MS - 1 }), { verdict: "wait" });
  assert.deepEqual(waitVerdict({ ...handoff, handoffMs: HANDOFF_LIMIT_MS }), { verdict: "fail", step: "item-handoff" });
  assert.deepEqual(waitVerdict({ ...handoff, runner: { running: false, state: "stopped" } }), { verdict: "fail", step: "runner-ended" });
});

it("lists pipeline-smoke trigger paths that exist in this repository", () => {
  const repository = new URL("../../../", import.meta.url);
  const paths = smokeTriggerPaths(readFileSync(new URL("AGENTS.md", repository), "utf8"));
  const serverPaths = ["scripts/rehearsals/smoke-server.mjs", "scripts/rehearsals/smoke-server-listener.cjs"];
  const sharedCiPaths = ["scripts/rehearsals/rehearse-codex-macos.mjs", "scripts/rehearsals/codex-init-eval.mjs", "scripts/rehearsals/client-ci-contract.mjs", "scripts/rehearsals/client-init-smoke-steps.mjs", "scripts/rehearsals/gate-environment.mjs", "scripts/rehearsals/gate-record.mjs", "scripts/windows/package-windows-plugin.mjs", "scripts/macos/package-plugin.mjs"];
  for (const expected of ["packages/app-core/pipeline", "packages/shared/templates", "src/server/templates/release-preparation.ts", "src/server/templates/release-preparation.test.ts", "src/server/templates/runbook-query.ts", "tests/server/runbook-stale.test.ts", "plugin/skills/watch", "scripts/rehearsals/pipeline-smoke-steps.mjs", ".github/actions/smoke-database", ".github/actions/gate-record", ...sharedCiPaths, ...serverPaths]) assert.ok(paths.includes(expected), expected);
  const initWorkflow = readFileSync(new URL(".github/workflows/client-init-smoke.yml", repository), "utf8");
  assert.ok(initWorkflow.includes('      - "scripts/rehearsals/smoke-server*"'));
  for (const expected of sharedCiPaths) assert.ok(initWorkflow.includes(`      - "${expected}"`), `${expected} must select installation verification`);
  for (const entry of paths) assert.ok(existsSync(new URL(entry, repository)), `${entry} does not exist`);
  assert.deepEqual(smokeTriggerPaths("no command here"), []);
});

it("keeps pipeline, template and rehearsal files inside the actual Git trigger pathspec", t => {
  const repository = new URL("../../../", import.meta.url);
  const paths = smokeTriggerPaths(readFileSync(new URL("AGENTS.md", repository), "utf8"));
  function files(directory) {
    return readdirSync(new URL(directory + "/", repository), { withFileTypes: true }).flatMap(entry => {
      const file = directory + "/" + entry.name;
      return entry.isDirectory() ? files(file) : /\.(?:cjs|mjs|ts|mts)$/.test(file) ? [file] : [];
    });
  }
  const serverTargets = ["src/server/templates/release-preparation.ts", "src/server/templates/release-preparation.test.ts", "src/server/templates/runbook-query.ts", "tests/server/runbook-stale.test.ts"];
  const targets = [...new Set([
    ...files("packages/app-core/pipeline"), ...files("packages/shared/templates"), ...files("plugin/runtime/templates"),
    ...files("scripts/rehearsals/pipeline"), ...files("scripts/rehearsals/agent-eval"), ...files(".github/actions/gate-record"),
    ".github/actions/gate-record/action.yml", "scripts/rehearsals/smoke-server-listener.cjs", "scripts/rehearsals/smoke-server.mjs",
    "scripts/rehearsals/agent-eval-summary.mjs", "scripts/rehearsals/pipeline-smoke-steps.mjs",
    "scripts/rehearsals/codex-init-eval.mjs", "scripts/rehearsals/client-init-smoke-steps.mjs",
    "scripts/rehearsals/gate-environment.mjs", "scripts/rehearsals/gate-record.mjs",
    "plugin/runtime/role-command-execution.test.mjs", "plugin/runtime/role-files.test.mjs", "plugin/runtime/role-git.test.mjs",
    ...files("scripts/rehearsals/support"), ...files("scripts/rehearsals/client-init"),
    "scripts/rehearsals/rehearsal-compatibility.test.mjs", "scripts/checks/rehearsal-boundaries.test.mjs",
    "src/server/pipeline/input-validation.ts", "src/server/pipeline/input-validation.test.ts", ...serverTargets,
  ])];
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), "stagekeeper-trigger-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", env: environment, windowsHide: true }).trim();
  const document = "docs/proposals/active/unrelated.md";
  for (const file of [...targets, document]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "before\n");
  }
  git("init", "-q");
  git("-c", "core.autocrlf=false", "add", "--", ...targets, document);
  for (const file of targets) {
    writeFileSync(join(root, file), "after\n");
    assert.equal(git("diff", "--name-only", "--", ...paths), file, file);
    if (serverTargets.includes(file)) assert.equal(git("diff", "--name-only", "--", ...paths.filter(value => value !== file)), "", file + " must have its own trigger");
    writeFileSync(join(root, file), "before\n");
  }
  writeFileSync(join(root, document), "after\n");
  assert.equal(git("diff", "--name-only", "--", ...paths), "");
});
