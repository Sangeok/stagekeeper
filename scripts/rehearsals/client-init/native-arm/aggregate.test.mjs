import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aggregate } from "./aggregate.mjs";
import { inventories } from "./validate.mjs";

const context = { candidate: "1".repeat(40), template: "2".repeat(40), runId: "123", attempt: "1" };
const previous = "3".repeat(40);
const version = "9.8.7";
const stamp = [context.runId, context.attempt, context.candidate].join(":");

function sample() {
  const needs = {
    plan: { result: "success", outputs: { previous, version } },
    "native-windows": { result: "success", outputs: {} },
    "native-arm": { result: "success", outputs: { provenance: stamp } },
  };
  for (const [platform, id, os] of [["windows", "native-windows", "win32-x64"], ["macos", "native-arm", "darwin-arm64"]]) {
    for (const scenario of ["new-user", "update"]) {
      const leg = platform + "_" + scenario.replace("-", "_");
      const summary = { client: "claude", clientVersion: "1.2.3", pluginVersion: version, os, osVersion: platform === "macos" ? "15.8.3" : "10.0.20348", scenario, pluginSource: "github-branch", pluginCommit: context.candidate, templatesCommit: context.template, steps: inventories[scenario].map(step => ({step, result:"pass"})), seconds: 3, result: "pass" };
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

test("a verification SHA never writes an official receipt, including on a protected ref", () => {
  const workflow = readFileSync(new URL("../../../../.github/workflows/client-init-smoke.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const section = workflow.split("\n  record:\n")[1];
  assert.ok(section, "official recorder exists");
  const guard = section.split("\n").find(line => line.startsWith("    if:"));
  assert.match(guard, /always\(\).*github\.event_name == 'workflow_dispatch' && !inputs\.verification_sha && \(github\.ref == 'refs\/heads\/dev' \|\| github\.ref == 'refs\/heads\/main'\)/);
});
