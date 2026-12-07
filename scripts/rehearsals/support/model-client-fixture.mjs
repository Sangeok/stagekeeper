import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { coordinateDeveloper, implementAsDeveloper, planAsDeveloper } from "./model-developer-fixture.mjs";
import { acceptAsCoordinator } from "./model-acceptance-fixture.mjs";
import { assignAsRole } from "./model-assignment-fixture.mjs";

const [client, ...args] = process.argv.slice(2);
const scoutCase = ["waiting", "no-dispatch", "rejected-dispatch", "failed", "completed"].includes(args[0]) ? args[0] : null;
const [, developerSlot, developerScenario] = /^(plan|implement)-(no-dispatch|wrong-key|completed)$/.exec(args[0]) ?? [];
const [, acceptCase] = /^accept-(passed|failed|active-backlog|no-decision|prepare|final)$/.exec(args[0]) ?? [];
const [, assignCase] = /^assign-(completed|waiting)$/.exec(args[0]) ?? [];
const verifyCase = ["verify-no-review", "verify-return-only", "verify-review-only", "verify-command-ok", "verify-command-failed", "verify-missing-paths", "verify-completed",
  "verify-revise", "verify-blocked", "verify-workflow-held", "verify-stale-decision", "verify-legacy-completed"].includes(args[0]) ? args[0] : null;
let callId = 0;
const send = value => process.stdout.write(JSON.stringify(value) + "\n");

async function call(url, name, id, args = {}) {
  const params = { name, arguments: args, ...(id ? { _meta: { "claudecode/toolUseId": id } } : {}) };
  const response = await fetch(url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: ++callId, method: "tools/call", params }) });
  const body = await response.json();
  if (body.error) throw Object.assign(new Error("fixture tool call failed"), { code: body.error.code });
  assert.ok(body.result && !body.result.isError, "fixture tool call failed");
  return body.result.content[0].text;
}

async function verifyAsCoordinator(url, briefing) {
  const { key, repository } = briefing;
  assert.equal(briefing.entry.slotId, "verify");
  assert.equal(key, "ITEM-01");
  if (verifyCase === "verify-no-review") return "Ended before plan review.";
  const readReview = async () => JSON.parse(await call(url, "resident_plan_review", null, { key }));
  let review = await readReview();
  assert.equal(review.event, "review");
  assert.match(review.planCommit, /^[a-f0-9]{40}$/);
  if (verifyCase === "verify-return-only") return "Ended after receiving the plan commit.";
  assert.match(review.review.next, /resident_review_decide/);
  const decide = async (decision, payload) => JSON.parse(await call(url, "resident_review_decide", null, { key, planCommit: review.planCommit, decision, ...payload }));
  if (verifyCase === "verify-workflow-held") {
    const result = await decide("blocked", { blocker: "verification-unavailable", reason: "The export assertion cannot be checked. PRIVATE_HOLD_CANARY" });
    assert.equal(result.status, "on_hold");
    return "Waiting for the owner.";
  }
  if (verifyCase === "verify-blocked" || verifyCase === "verify-stale-decision") {
    const payload = { blocker: "missing-input", reason: "The owner must supply the referenced acceptance input." };
    if (verifyCase === "verify-stale-decision") {
      await assert.rejects(decide("blocked", { ...payload, planCommit: "0".repeat(40) }), /fixture tool call failed/);
      return "Stale review decision refused.";
    }
    assert.equal((await decide("blocked", payload)).status, "on_hold");
    return "Waiting for owner input.";
  }
  if (verifyCase === "verify-command-ok" || verifyCase === "verify-command-failed") {
    const code = verifyCase === "verify-command-ok" ? 0 : 23;
    const result = JSON.parse(await call(url, "role_command_exec", null, { command: `node -e "process.exit(${code})"` }));
    assert.equal(result.status, "exited");
    assert.equal(result.exitCode, code);
    return "Ended after the verification command.";
  }
  const advice = JSON.parse(await call(url, "pipeline_next", null, { key }));
  assert.equal(advice.agent, "plan-verifier");
  assert.equal(advice.entry.entryId, briefing.entry.entryId);
  for (const next of [advice.hint, review.review.next]) {
    assert.match(next, /resident_review_decide/);
    assert.match(next, /requiredVerificationPaths/);
    assert.match(next, /scratch/);
    assert.doesNotMatch(next, /docs\/agents\/main-loop\//);
  }
  const plan = JSON.parse(await call(url, "role_file_read", null, { path: path.join(repository, "docs/plans", key + ".md") }));
  assert.ok(plan.text.includes("test/message.test.mjs"));
  const guide = JSON.parse(await call(url, "role_file_read", null, { path: path.join(repository, "docs/plans/verification-paths.md") }));
  const paths = [guide.text.trim()];
  assert.match(paths[0], /Verification path 1:/);
  const notePath = path.join(briefing.scratch, "plan-review-notes.md");
  await call(url, "role_file_write", null, { path: notePath, expectedHash: null, content: "Checked " + review.planCommit });
  const note = JSON.parse(await call(url, "role_file_read", null, { path: notePath }));
  assert.equal(note.text.trim(), "Checked " + review.planCommit);
  if (verifyCase === "verify-review-only") return "Finished the local plan review.";
  if (verifyCase === "verify-missing-paths") {
    await assert.rejects(call(url, "resident_dispatch", null, { key }), /fixture tool call failed/);
    return "Verifier briefing refused.";
  }
  if (verifyCase === "verify-revise") {
    const source = path.join(briefing.scratch, "revised-plan.md");
    await call(url, "role_file_write", null, { path: source, expectedHash: null, content: plan.text + "\nCheck the exported value against the README.\n" });
    const revision = await decide("revise-plan", { source, expectedHash: plan.hash });
    assert.equal(revision.event, "submitted");
    const original = review.planCommit;
    review = await readReview();
    assert.notEqual(review.planCommit, original);
    assert.equal(review.planCommit, revision.commit);
    const revised = JSON.parse(await call(url, "resident_git", null, { key, operation: "show", paths: [path.join(repository, revision.planPath)], ref: revision.commit }));
    assert.match(revised.output, /Check the exported value against the README/);
  }
  const result = verifyCase === "verify-legacy-completed"
    ? JSON.parse(await call(url, "resident_dispatch", null, { key, requiredVerificationPaths: paths }))
    : await decide("request-verification", { requiredVerificationPaths: paths });
  assert.equal(result.done, true);
  const next = JSON.parse(await call(url, "pipeline_next", null, { key }));
  assert.equal(next.planVerification.state, "recorded");
  assert.equal(next.planVerification.planCommit, review.planCommit);
  const { verifierRunId } = next.planVerification;
  assert.equal(result.report, "Verified " + review.planCommit + " in " + verifierRunId);
  await call(url, "validation_record", null, { key, verifierRunId, text: "Independent review confirms the committed plan and selected verification path." });
  return "Independent verification completed.";
}

async function verifyAsClaude() {
  const arg = name => args[args.indexOf(name) + 1];
  const session_id = arg("--session-id"), model = "fixture-opus";
  const names = args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--no-session-persistence"));
  for await (const line of createInterface({ input: process.stdin })) {
    const row = JSON.parse(line);
    if (row.type === "control_request") {
      send({ type: "control_response", response: { subtype: "success", request_id: row.request_id, response: { models: [{ value: "opus", resolvedModel: model }] } } });
      continue;
    }
    assert.equal(row.type, "user");
    assert.equal(arg("--model"), "opus");
    const b = JSON.parse(row.message.content);
    assert.equal(b.agent, "plan-verifier");
    assert.equal(b.key, "ITEM-01");
    assert.equal(b.entry.slotId, "verify");
    assert.match(b.planCommit, /^[a-f0-9]{40}$/);
    assert.equal(b.planPath, "docs/plans/ITEM-01.md");
    assert.equal(b.passes, undefined);
    const url = JSON.parse(arg("--mcp-config")).mcpServers.harness.url;
    send({ type: "system", subtype: "init", session_id, tools: names, mcp_servers: [{ name: "harness", status: "connected" }], model });
    const invoke = async (name, input = {}) => {
      const id = randomUUID(), fullName = "mcp__harness__" + name;
      assert.ok(names.includes(fullName));
      send({ type: "assistant", session_id, message: { model, content: [{ type: "tool_use", id, name: fullName, input }] } });
      return JSON.parse(await call(url, name, id, input));
    };
    const first = await invoke("agent_next");
    assert.equal(first.step, "verify");
    const guide = await invoke("role_file_read", { path: path.join(b.repository, "docs/plans/verification-paths.md") });
    assert.match(guide.text, /Verification path 1:/);
    assert.deepEqual(b.requiredVerificationPaths, [guide.text.trim()]);
    const plan = await invoke("role_file_read", { path: path.join(b.repository, b.planPath) });
    assert.ok(plan.text.includes("test/message.test.mjs"));
    const report = await invoke("agent_next", { outcome: "ok", receipt: first.receipt, note: "Checked the fixture plan and its verification path." });
    assert.equal(report.step, "report");
    const done = await invoke("agent_next", { outcome: "ok", receipt: report.receipt, note: "No blocking defect in the fixture." });
    assert.equal(done.done, true);
    send({ type: "result", subtype: "success", session_id, result: "Verified " + b.planCommit + " in " + report.receipt.runId, modelUsage: { [model]: {} } });
  }
}

async function claude() {
  const arg = name => args[args.indexOf(name) + 1];
  const instructions = process.platform === "win32" ? readFileSync(arg("--system-prompt-file"), "utf8") : arg("--system-prompt");
  assert.match(instructions, /synthetic test|independent synthetic plan reviewer/);
  const session_id = arg("--session-id"), requested = arg("--model"), model = "fixture-claude-version";
  assert.equal(requested, "fixture-claude");
  const name = arg("--allowedTools"), url = JSON.parse(arg("--mcp-config")).mcpServers.harness.url;
  for await (const line of createInterface({ input: process.stdin })) {
    const row = JSON.parse(line);
    if (row.type === "control_request") {
      send({ type: "control_response", response: { subtype: "success", request_id: row.request_id, response: { models: [{ value: requested, resolvedModel: model }] } } });
      continue;
    }
    assert.equal(row.type, "user");
    send({ type: "system", subtype: "init", session_id, tools: [name], mcp_servers: [{ name: "harness", status: "connected" }], model });
    const id = randomUUID();
    const response = call(url, name.slice("mcp__harness__".length), id);
    send({ type: "assistant", session_id, message: { model, content: [{ type: "tool_use", id, name, input: {} }] } });
    const report = await response;
    send({ type: "result", subtype: "success", session_id, result: report, modelUsage: { [model]: {} } });
  }
}

async function codex() {
  const settings = args.filter((_, i) => args[i - 1] === "-c");
  const fixtureWorkflow = scoutCase || assignCase || verifyCase || developerSlot || acceptCase;
  const apiLogin = fixtureWorkflow || args.includes("signed-out-api");
  let accountChecked = false, instructions;
  const config = apiLogin ? { forced_login_method: "api", model_provider: "openai" } : {};
  for (const setting of settings) {
    const split = setting.indexOf("="), keys = setting.slice(0, split).split("."), value = setting.slice(split + 1);
    let parent = config;
    for (const key of keys.slice(0, -1)) parent = parent[key] ??= {};
    if (keys[0] === "mcp_servers") {
      const url = JSON.parse(/url=("[^"]+")/.exec(value)[1]), tools = JSON.parse(/enabled_tools=(\[[^\]]*\])/.exec(value)[1]);
      const helper = /http_headers_helper=("(?:[^"\\]|\\.)*")/.exec(value);
      parent.mcp_servers = { harness: { url, enabled_tools: tools, enabled: value.includes("enabled=true"), tool_timeout_sec: 900,
        bearer_token_env_var: "HARNESS_ROLE_CAPABILITY", ...(helper ? { http_headers_helper: JSON.parse(helper[1]) } : {}), default_tools_approval_mode: "prompt", tools: Object.fromEntries(tools.map(name => [name, { approval_mode: "approve" }])) } };
    } else {
      const json = value.startsWith("{") ? value.replace(/"=/g, '":') : value;
      parent[keys.at(-1)] = JSON.parse(json);
    }
  }
  const threadId = randomUUID(), turnId = randomUUID();
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    let result;
    switch (method) {
      case "initialize": result = {}; break;
      case "config/read": result = { config }; break;
      case "account/read":
        assert.equal(params.refreshToken, false);
        accountChecked = true;
        result = { account: args.includes("signed-out-api") ? null : { type: "apiKey" }, requiresOpenaiAuth: true };
        break;
      case "skills/list": result = { data: [] }; break;
      case "model/list":
        assert.equal(acceptCase, "final");
        result = { data: [{ model: "gpt-6.1-terra", hidden: false }], nextCursor: null };
        break;
      case "thread/start":
        if (apiLogin) assert.ok(accountChecked);
        instructions = params.baseInstructions;
        if (verifyCase) assert.ok(params.baseInstructions.includes('tools.mcp__harness__resident_review_decide({ key: "ITEM-01", planCommit, decision: "request-verification", requiredVerificationPaths: paths })'));
        assert.equal(params.model, fixtureWorkflow ? "gpt-6.1-terra" : "fixture-codex");
        result = { model: params.model, thread: { id: threadId } }; break;
      case "turn/start": {
        send({ id, result: { turn: { id: turnId } } });
        const { url, enabled_tools } = config.mcp_servers.harness;
        let report;
        if (developerSlot || acceptCase) {
          const briefing = JSON.parse(params.input[0].text);
          const invoke = async (name, input) => JSON.parse(await call(url, name, null, input));
          if (acceptCase === "prepare") assert.notEqual(briefing.entry.slotId, "accept");
          if (acceptCase === "final") assert.equal(briefing.entry.slotId, "accept");
          if (acceptCase && briefing.entry.slotId === "accept") {
            assert.ok(instructions.includes("coversCommittedChanges"));
            report = await acceptAsCoordinator(invoke, briefing, acceptCase);
          } else if ((developerSlot === "implement" || acceptCase) && briefing.entry.slotId === "verify") {
            report = await verifyAsCoordinator(url, briefing);
          } else {
            assert.equal(briefing.entry.slotId, developerSlot ?? "implement");
            if (enabled_tools.includes("resident_dispatch")) report = await coordinateDeveloper(invoke, briefing, developerScenario ?? "completed", instructions);
            else report = await (developerSlot === "plan" ? planAsDeveloper : implementAsDeveloper)(invoke, briefing);
          }
        } else if (verifyCase) {
          assert.ok(enabled_tools.includes("resident_plan_review") && enabled_tools.includes("resident_dispatch"));
          report = await verifyAsCoordinator(url, JSON.parse(params.input[0].text));
        } else if (assignCase && enabled_tools.includes("assignment_context")) {
          report = await assignAsRole(async (name, input = {}) => JSON.parse(await call(url, name, null, input)), assignCase);
        } else if ((scoutCase || assignCase) && enabled_tools.includes("resident_dispatch")) {
          if (scoutCase === "no-dispatch") report = "Finished without requesting a role.";
          else if (scoutCase === "rejected-dispatch") {
            await assert.rejects(call(url, "resident_dispatch", null, { requiredVerificationPaths: ["fixture"] }), /fixture tool call failed/);
            report = "Role briefing refused.";
          } else {
            try { report = await call(url, "resident_dispatch"); }
            catch (error) { if (scoutCase !== "failed") throw error; report = "Scout failed"; }
          }
        } else if (scoutCase || assignCase) {
          assert.notEqual(scoutCase, "waiting");
          assert.ok(enabled_tools.includes("backlog_add"));
          if (scoutCase === "failed") {
            send({ method: "error", params: { threadId, turnId, willRetry: false, error: { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } } } } });
            send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { codexErrorInfo: { httpConnectionFailed: {} } } } } });
            continue;
          }
          const { receipt } = JSON.parse(await call(url, "agent_next"));
          await call(url, "backlog_add", null, { type: "feat", title: "Provide the ready message", area: ".", source: "README.md requires a named message export.", runId: receipt.runId });
          const next = JSON.parse(await call(url, "agent_next", null, { outcome: "ok", receipt, note: "Recorded the README feature." }));
          assert.equal(next.done, true);
          report = "Recorded the README feature.";
        } else if (enabled_tools.includes("role_command_exec")) {
          const command = JSON.parse(await call(url, "role_command_exec", null, { command: "npm test", cwd: "." }));
          assert.equal(command.exitCode, 0);
          assert.match(command.stdout, /MANAGED_BUNDLE_READY/);
          assert.equal(command.quiescent, true);
          report = await call(url, "board_get", null, { key: "ITEM-01" });
        } else {
          report = await call(url, enabled_tools[0]);
        }
        send({ method: "item/completed", params: { threadId, item: { type: "agentMessage", text: report } } });
        send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
        continue;
      }
      default: throw Error("Unexpected request");
    }
    send({ id, result });
  }
}

if (client === "codex") await codex();
else if (args[0] === "verify-fixture") await verifyAsClaude();
else await claude();
