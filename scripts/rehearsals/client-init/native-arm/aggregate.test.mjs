import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aggregate } from "./aggregate.mjs";
import { inventories } from "./validate.mjs";

const context = { candidate: "1".repeat(40), template: "2".repeat(40), runId: "123", attempt: "1", armRunner: "macos-26" };
const previous = "3".repeat(40);
const version = "9.8.7";
const stamp = [context.runId, context.attempt, context.candidate].join(":");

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

test("all four full, current receipts survive the end-to-end recorder interface", () => {
  const result = aggregate(sample(), context);
  assert.equal(result.ok, true);
  assert.equal(Object.keys(result.outputs).length, 4);
  for (const key of ["summary_windows_new_user","summary_windows_update","summary_macos_new_user","summary_macos_update"]) {
    const record = JSON.parse(result.outputs[key]);
    assert.equal(record.steps.length, key.endsWith("update") ? 22 : 23);
  }
});
for (const job of ["plan", "native-arm", "native-windows"]) {
  for (const result of ["failure", "skipped", "cancelled", undefined]) {
    test(job + " " + result + " cannot grant a gate even with four positive summaries", () => {
      const input = sample(); input[job].result = result;
      assert.deepEqual(aggregate(input,context).outputs,{});
      assert.equal(aggregate(input,context).ok,false);
    });
  }
}
for (const [why, mutate] of [
  ["missing Windows update", i => delete i["native-windows"].outputs.summary_windows_update],
  ["malformed ARM", i => i["native-arm"].outputs.summary_macos_update = "{"],
  ["older run attempt", i => i["native-arm"].outputs.provenance = "123:2:" + context.candidate],
  ["old Windows result", i => i["native-windows"].outputs.provenance_windows_new_user = "122:1:" + context.candidate],
  ["wrong baseline", i => i.plan.outputs.previous = "6".repeat(40)],
  ["wrong version", i => i.plan.outputs.version = "0.6.47"],
  ["foreign template", i => i["native-arm"].outputs.summary_macos_new_user = i["native-arm"].outputs.summary_macos_new_user.replace(context.template, "0".repeat(40))],
  ["wrong platform", i => i["native-windows"].outputs.summary_windows_update = i["native-arm"].outputs.summary_macos_update],
  ["wrong plan runner", i => i.plan.outputs.arm_runner = "macos-15"],
  ["wrong plan major", i => i.plan.outputs.arm_os_major = "15"],
  ["missing plan runner", i => delete i.plan.outputs.arm_runner],
  ["missing plan major", i => delete i.plan.outputs.arm_os_major],
  ["missing observed ARM version", i => delete i["native-arm"].outputs.arm_os_version],
  ["wrong observed ARM version", i => i["native-arm"].outputs.arm_os_version = "15.8.3"],
  ["mixed ARM major", i => {const s=JSON.parse(i["native-arm"].outputs.summary_macos_update);s.osVersion="15.8.3";i["native-arm"].outputs.summary_macos_update=JSON.stringify(s)}],
  ["mixed ARM patch", i => {const s=JSON.parse(i["native-arm"].outputs.summary_macos_update);s.osVersion="26.7.2";i["native-arm"].outputs.summary_macos_update=JSON.stringify(s)}],
  ["missing ARM scenario OS", i => {const s=JSON.parse(i["native-arm"].outputs.summary_macos_new_user);delete s.osVersion;i["native-arm"].outputs.summary_macos_new_user=JSON.stringify(s)}],
  ["incomplete inventory", i => {const s=JSON.parse(i["native-windows"].outputs.summary_windows_update);s.steps.pop();i["native-windows"].outputs.summary_windows_update=JSON.stringify(s)}],
  ["unknown field", i => {const s=JSON.parse(i["native-arm"].outputs.summary_macos_update);s.unpublished="never echo me";i["native-arm"].outputs.summary_macos_update=JSON.stringify(s)}],
]) {
  test(why + " is rejected without publishing partial passes", () => {
    const input=sample();mutate(input);
    const result=aggregate(input,context);
    assert.equal(result.ok,false);
    assert.deepEqual(result.outputs,{});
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
    assert.deepEqual(result.outputs,{});
  }
  const reverse = aggregate(sample("macos-15","15","26.7.3"),{...context,armRunner:"macos-15"});
  assert.equal(reverse.ok,false);
  assert.deepEqual(reverse.outputs,{});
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
});
