import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findingIssue, gateRow } from "../../../../.github/actions/gate-record/record.mjs";
import { aggregate } from "./aggregate.mjs";
import { inventories } from "./validate.mjs";

const context = { candidate: "1".repeat(40), template: "2".repeat(40), runId: "123", attempt: "1", armRunner: "macos-26" };
const previous = "3".repeat(40);
const version = "9.8.7";
const stamp = [context.runId, context.attempt, context.candidate].join(":");
const windows = ["windows_new_user", "windows_update"];
const macos = ["macos_new_user", "macos_update"];
const legs = [...windows, ...macos];

function sample(armRunner = "macos-26", armOsMajor = "26", armOsVersion = "26.7.3") {
  const needs = {
    plan: { result: "success", outputs: { previous, version, arm_runner: armRunner, arm_os_major: armOsMajor } },
    "native-windows": { result: "success", outputs: {} },
    "native-arm": { result: "success", outputs: { provenance: stamp, arm_os_version: armOsVersion } },
  };
  for (const [platform, id, os] of [["windows", "native-windows", "win32-x64"], ["macos", "native-arm", "darwin-arm64"]]) {
    for (const scenario of ["new-user", "update"]) {
      const leg = platform + "_" + scenario.replace("-", "_");
      const summary = { client: "claude", clientVersion: "1.2.3", pluginVersion: version, os, osVersion: platform === "macos" ? armOsVersion : "10.0.20348", scenario, pluginSource: "github-branch", pluginCommit: context.candidate, templatesCommit: context.template, steps: inventories[scenario].map(step => ({step, result:"pass"})), seconds: 3, result: "pass" };
      if (scenario === "update") summary.previousCommit = previous;
      needs[id].outputs["summary_" + leg] = JSON.stringify(summary);
      if (platform === "windows") needs[id].outputs["provenance_" + leg] = stamp;
    }
  }
  return needs;
}

function summaries(allowed) {
  const needs = sample();
  const outputs = { ...needs["native-windows"].outputs, ...needs["native-arm"].outputs };
  return Object.fromEntries(allowed.map(leg => ["summary_" + leg, outputs["summary_" + leg]]));
}

function record(result) {
  return gateRow({
    workflow: "client-init-smoke", event: "workflow_dispatch", ref: "refs/heads/dev", commit: context.candidate,
    runId: context.runId, runAttempt: context.attempt, result: result.conclusion, legs, summaries: result.outputs,
  });
}

function cli(t, needs) {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), "stagekeeper-install-gate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, "outputs");
  writeFileSync(output, "");
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./aggregate.mjs", import.meta.url))], {
    encoding: "utf8",
    env: {
      INSTALL_NEEDS: typeof needs === "string" ? needs : JSON.stringify(needs), GITHUB_OUTPUT: output, GITHUB_SHA: context.candidate,
      TEMPLATE_COMMIT: context.template, GITHUB_RUN_ID: context.runId, GITHUB_RUN_ATTEMPT: context.attempt,
      ARM_RUNNER: context.armRunner,
    },
  });
  const lines = readFileSync(output, "utf8").trim().split(/\r?\n/).filter(Boolean);
  const entries = lines.map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]);
  const outputs = Object.fromEntries(entries);
  assert.equal(Object.keys(outputs).length, lines.length);
  return { status: result.status, outputs, text: result.stdout + result.stderr };
}

test("all four full, current receipts survive the end-to-end recorder interface", t => {
  const result = aggregate(sample(), context);
  assert.equal(result.ok, true);
  assert.equal(result.conclusion, "success");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.outputs, summaries(legs));
  assert.equal(Object.keys(result.outputs).length, 4);
  for (const key of ["summary_windows_new_user","summary_windows_update","summary_macos_new_user","summary_macos_update"]) {
    const record = JSON.parse(result.outputs[key]);
    assert.equal(record.steps.length, key.endsWith("update") ? 22 : 23);
  }
  const command = cli(t, sample());
  assert.equal(command.status, 0);
  assert.deepEqual(command.outputs, { record_conclusion: "success", ...summaries(legs) });
});

test("an abandoned ARM allocation retains only the two current Windows passes without opening a finding", t => {
  const input = sample();
  input["native-arm"] = { result: "abandoned", outputs: {} };
  const result = aggregate(input, context);
  assert.equal(result.ok, false);
  assert.deepEqual(result.outputs, summaries(windows));
  assert.equal(result.conclusion, "abandoned");
  const row = record(result);
  assert.equal(row.conclusion, "abandoned");
  assert.deepEqual(row.legs.map(({ leg, result }) => [leg, result]), [
    ["windows_new_user", "pass"], ["windows_update", "pass"], ["macos_new_user", "missing"], ["macos_update", "missing"],
  ]);
  assert.deepEqual(row.findings, []);
  assert.equal(findingIssue(row, "example/project", "319"), null);
  const command = cli(t, input);
  assert.equal(command.status, 1);
  assert.deepEqual(command.outputs, { record_conclusion: "abandoned", ...summaries(windows) });
});

test("a cancelled native job with no evidence does not invalidate the other platform or grant a pass", t => {
  const input = sample();
  input["native-windows"] = { result: "cancelled", outputs: {} };
  const result = aggregate(input, context);
  assert.equal(result.ok, false);
  assert.equal(result.conclusion, "cancelled");
  assert.deepEqual(result.outputs, summaries(macos));
  const row = record(result);
  assert.deepEqual(row.legs.map(leg => leg.result), ["missing", "missing", "pass", "pass"]);
  assert.deepEqual(row.findings, []);
  assert.equal(findingIssue(row, "example/project", "319"), null);
  const command = cli(t, input);
  assert.equal(command.status, 1);
  assert.deepEqual(command.outputs, { record_conclusion: "cancelled", ...summaries(macos) });
});

test("malformed and stale receipts or an actual failure outrank an interrupted native allocation", t => {
  for (const [jobResult, mutate, allowed] of [
    ["abandoned", input => { input["native-windows"].outputs.summary_windows_update = "{never echo me"; }, [windows[0]]],
    ["cancelled", input => { input["native-windows"].outputs.provenance_windows_new_user = "123:2:" + context.candidate; }, [windows[1]]],
    ["abandoned", input => { input["native-windows"].result = "failure"; }, windows],
  ]) {
    const input = sample();
    input["native-arm"] = { result: jobResult, outputs: {} };
    mutate(input);
    const result = aggregate(input, context);
    assert.equal(result.ok, false);
    assert.equal(result.conclusion, "failure");
    assert.deepEqual(result.outputs, summaries(allowed));
    const row = record(result);
    assert.deepEqual(row.findings, ["gate-failed", "missing-summary"]);
    assert.ok(findingIssue(row, "example/project", "319"));
    const command = cli(t, input);
    assert.equal(command.status, 1);
    assert.deepEqual(command.outputs, { record_conclusion: "failure", ...summaries(allowed) });
    assert.ok(!command.text.includes("never echo me"));
  }
});

test("interrupted jobs may omit receipts but cannot hide malformed evidence or stale provenance", () => {
  for (const change of [
    { summary_macos_update: "{never echo me" },
    { provenance: "123:2:" + context.candidate },
    { arm_os_version: "15.8.3" },
    { summary_macos_update: summaries(macos).summary_macos_update },
  ]) {
    const input = sample();
    input["native-arm"] = { result: "abandoned", outputs: change };
    const result = aggregate(input, context);
    assert.equal(result.ok, false);
    assert.equal(result.conclusion, "failure");
    assert.deepEqual(result.outputs, summaries(windows));
    assert.ok(!JSON.stringify(result).includes("never echo me"));
  }
  const input = sample();
  input["native-arm"] = { result: "abandoned", outputs: {} };
  input["native-windows"] = { result: "cancelled", outputs: {} };
  const result = aggregate(input, context);
  assert.equal(result.ok, false);
  assert.equal(result.conclusion, "cancelled");
  assert.deepEqual(result.outputs, {});
});

test("invalid shared provenance suppresses every receipt even when a native job is interrupted", () => {
  for (const change of [{ candidate: "invalid" }, { template: "" }, { runId: "0" }, { attempt: "0" }]) {
    const input = sample();
    input["native-arm"] = { result: "cancelled", outputs: {} };
    const result = aggregate(input, { ...context, ...change });
    assert.equal(result.ok, false);
    assert.equal(result.conclusion, "failure");
    assert.deepEqual(result.outputs, {});
  }
});

test("the CLI records failure without exposing malformed job metadata", t => {
  const command = cli(t, "{never echo me");
  assert.equal(command.status, 1);
  assert.deepEqual(command.outputs, { record_conclusion: "failure" });
  assert.ok(!command.text.includes("never echo me"));
});
for (const job of ["plan", "native-arm", "native-windows"]) {
  for (const result of ["failure", "skipped", "cancelled", undefined]) {
    test(job + " " + result + " cannot grant a gate even with four positive summaries", () => {
      const input = sample(); input[job].result = result;
      const aggregated = aggregate(input, context);
      assert.deepEqual(aggregated.outputs, job === "plan" ? {} : summaries(legs));
      assert.equal(aggregated.ok, false);
      assert.equal(aggregated.conclusion, job !== "plan" && result === "cancelled" ? "cancelled" : "failure");
    });
  }
}
const without = (...excluded) => legs.filter(leg => !excluded.includes(leg));
for (const [why, mutate, allowed] of [
  ["missing Windows update", i => delete i["native-windows"].outputs.summary_windows_update, without("windows_update")],
  ["malformed ARM", i => i["native-arm"].outputs.summary_macos_update = "{", without("macos_update")],
  ["older run attempt", i => i["native-arm"].outputs.provenance = "123:2:" + context.candidate, windows],
  ["old Windows result", i => i["native-windows"].outputs.provenance_windows_new_user = "122:1:" + context.candidate, without("windows_new_user")],
  ["wrong baseline", i => i.plan.outputs.previous = "6".repeat(40), without("windows_update", "macos_update")],
  ["wrong version", i => i.plan.outputs.version = "0.6.47", []],
  ["foreign template", i => i["native-arm"].outputs.summary_macos_new_user = i["native-arm"].outputs.summary_macos_new_user.replace(context.template, "0".repeat(40)), without("macos_new_user")],
  ["wrong platform", i => i["native-windows"].outputs.summary_windows_update = i["native-arm"].outputs.summary_macos_update, without("windows_update")],
  ["wrong plan runner", i => i.plan.outputs.arm_runner = "macos-15", windows],
  ["wrong plan major", i => i.plan.outputs.arm_os_major = "15", windows],
  ["missing plan runner", i => delete i.plan.outputs.arm_runner, windows],
  ["missing plan major", i => delete i.plan.outputs.arm_os_major, windows],
  ["missing observed ARM version", i => delete i["native-arm"].outputs.arm_os_version, windows],
  ["wrong observed ARM version", i => i["native-arm"].outputs.arm_os_version = "15.8.3", windows],
  ["mixed ARM major", i => {const s=JSON.parse(i["native-arm"].outputs.summary_macos_update);s.osVersion="15.8.3";i["native-arm"].outputs.summary_macos_update=JSON.stringify(s)}, without("macos_update")],
  ["mixed ARM patch", i => {const s=JSON.parse(i["native-arm"].outputs.summary_macos_update);s.osVersion="26.7.2";i["native-arm"].outputs.summary_macos_update=JSON.stringify(s)}, without("macos_update")],
  ["missing ARM scenario OS", i => {const s=JSON.parse(i["native-arm"].outputs.summary_macos_new_user);delete s.osVersion;i["native-arm"].outputs.summary_macos_new_user=JSON.stringify(s)}, without("macos_new_user")],
  ["incomplete inventory", i => {const s=JSON.parse(i["native-windows"].outputs.summary_windows_update);s.steps.pop();i["native-windows"].outputs.summary_windows_update=JSON.stringify(s)}, without("windows_update")],
  ["unknown field", i => {const s=JSON.parse(i["native-arm"].outputs.summary_macos_update);s.unpublished="never echo me";i["native-arm"].outputs.summary_macos_update=JSON.stringify(s)}, without("macos_update")],
]) {
  test(why + " is rejected without publishing partial passes", () => {
    const input=sample();mutate(input);
    const result=aggregate(input,context);
    assert.equal(result.ok, false, "individual receipts cannot grant a partial gate pass");
    assert.equal(result.conclusion, "failure");
    assert.deepEqual(result.outputs, summaries(allowed));
    assert.ok(!JSON.stringify(result).includes("never echo me"));
  });
}

test("explicit macOS 15 dispatch accepts its matching exact version and all four complete receipts", () => {
  const selected = {...context,armRunner:"macos-15"};
  const result = aggregate(sample("macos-15","15","15.8.3"),selected);
  assert.equal(result.ok,true);
  assert.equal(Object.keys(result.outputs).length,4);
  assert.equal(JSON.parse(result.outputs.summary_macos_update).osVersion,"15.8.3");
});

test("an absent, unsupported or swapped dispatch choice cannot grant official receipts", () => {
  for (const armRunner of [undefined,"","macos-latest","macos-15","macos-26-intel"]) {
    const result = aggregate(sample(),{...context,armRunner});
    assert.equal(result.ok,false);
    assert.equal(result.conclusion, "failure");
    assert.deepEqual(result.outputs, summaries(windows));
  }
  const reverse = aggregate(sample("macos-15","15","26.7.3"),{...context,armRunner:"macos-15"});
  assert.equal(reverse.ok,false);
  assert.equal(reverse.conclusion, "failure");
  assert.deepEqual(reverse.outputs, summaries(windows));
});

test("a verification SHA never writes an official receipt, including on a protected ref", () => {
  const workflow = readFileSync(new URL("../../../../.github/workflows/client-init-smoke.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const section = workflow.split("\n  record:\n")[1];
  assert.ok(section, "official recorder exists");
  const guard = section.split("\n").find(line => line.startsWith("    if:"));
  assert.match(guard, /always\(\).*github\.event_name == 'workflow_dispatch' && !inputs\.verification_sha && \(github\.ref == 'refs\/heads\/dev' \|\| github\.ref == 'refs\/heads\/main'\)/);
});

test("manual native workflow binds one selected image to plan, runtime guards and aggregation", () => {
  const workflow = readFileSync(new URL("../../../../.github/workflows/client-init-smoke.yml", import.meta.url), "utf8").replace(/\r\n/g,"\n");
  const plan = workflow.split("\n  plan:\n")[1].split("\n  native-windows:\n")[0];
  const arm = workflow.split("\n  native-arm:\n")[1].split("\n  installation-gate:\n")[0];
  const aggregation = workflow.split("\n  installation-gate:\n")[1].split("\n  record:\n")[0];
  const recorder = workflow.split("\n  record:\n")[1];
  assert.match(workflow,/arm_runner:\n[\s\S]*?type: choice\n        default: macos-26\n        options:\n          - macos-26\n          - macos-15\n/);
  assert.ok(plan.includes('ARM_RUNNER: ${{ inputs.arm_runner }}'));
  assert.ok(plan.includes('node scripts/rehearsals/client-init/native-arm/runner-policy.mjs "$ARM_RUNNER" >> "$GITHUB_OUTPUT"'));
  assert.ok(arm.includes("runs-on: ${{ needs.plan.outputs.arm_runner == 'macos-15' && 'macos-15' || 'macos-26' }}"));
  assert.equal(arm.includes("strategy:"),false);
  assert.ok(arm.includes('node scripts/rehearsals/client-init/native-arm/runner-policy.mjs --assert "$ARM_RUNNER" "$ARM_OS_MAJOR" "$(sw_vers -productVersion)"'));
  assert.equal(arm.match(/ARM_RUNNER: \$\{\{ needs\.plan\.outputs\.arm_runner \}\}/g)?.length,2);
  assert.equal(arm.match(/ARM_OS_MAJOR: \$\{\{ needs\.plan\.outputs\.arm_os_major \}\}/g)?.length,2);
  assert.ok(arm.includes("arm_os_version: ${{ steps.smoke.outputs.arm_os_version }}"));
  assert.ok(aggregation.includes("ARM_RUNNER: ${{ inputs.arm_runner }}"));
  assert.ok(aggregation.includes("record_conclusion: ${{ steps.aggregate.outputs.record_conclusion }}"));
  const conclusion = recorder.split("result: >-\n")[1].split("\n          summaries:")[0].trim().replace(/\s+/g, " ");
  assert.equal(conclusion, [
    "${{ needs.installation-gate.result == 'success' && needs.installation-gate.outputs.record_conclusion == 'success' && 'success'",
    "|| needs.installation-gate.result == 'failure' && (needs.installation-gate.outputs.record_conclusion == 'abandoned'",
    "|| needs.installation-gate.outputs.record_conclusion == 'cancelled') && needs.installation-gate.outputs.record_conclusion",
    "|| !needs.installation-gate.outputs.record_conclusion && (needs.installation-gate.result == 'abandoned'",
    "|| needs.installation-gate.result == 'cancelled') && needs.installation-gate.result",
    "|| 'failure' }}",
  ].join(" "));
  assert.ok(recorder.includes("summaries: ${{ toJSON(needs.installation-gate.outputs) }}"));
});
