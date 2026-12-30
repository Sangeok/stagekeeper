import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inventories, readSummary } from "./validate.mjs";
import { expectedArmMajor, matchesArmVersion } from "./runner-policy.mjs";

const sha = /^[a-f0-9]{40}$/;
const version = /^\d+\.\d+\.\d+$/;
const number = /^[1-9]\d*$/;
const absent = value => value === undefined || value === "";
const matches = (pattern, value) => typeof value === "string" && pattern.test(value);

function verifiedReceipt(value, scenario, os, arm, plan, context) {
  if (typeof value !== "string" || /[\r\n]/.test(value)) return null;
  const record = readSummary(value, os, arm);
  if (!record || (os === "darwin-arm64" && record.osVersion !== arm.armOsVersion) ||
      record.scenario !== scenario || record.pluginCommit !== context.candidate ||
      record.templatesCommit !== context.template || record.pluginVersion !== plan.version ||
      !matches(version, record.clientVersion) ||
      (scenario === "update" ? record.previousCommit !== plan.previous : Object.hasOwn(record, "previousCommit")) ||
      record.result !== "pass" || Object.hasOwn(record, "failure") || inventories[scenario].length !== record.steps.length ||
      inventories[scenario].some((step, index) => step !== record.steps[index].step || record.steps[index].result !== "pass")) {
    return null;
  }
  return JSON.stringify(record);
}

export function aggregate(needs, context) {
  const plan = needs?.plan?.outputs ?? {};
  if (needs?.plan?.result !== "success" || !matches(sha, context.candidate) || !matches(sha, context.template) ||
      !matches(sha, plan.previous) || !matches(version, plan.version) ||
      !matches(number, context.runId) || !matches(number, context.attempt)) {
    return { ok: false, errors: ["invalid provenance"], outputs: {}, conclusion: "failure" };
  }
  const armRunner = context.armRunner;
  const armMajor = expectedArmMajor(armRunner);
  const armOsVersion = needs?.["native-arm"]?.outputs?.arm_os_version;
  const arm = { armRunner, armMajor, armOsVersion };
  const errors = [], interruptions = [], outputs = {};
  const stamp = [context.runId, context.attempt, context.candidate].join(":");
  for (const [platform, id, os] of [["windows", "native-windows", "win32-x64"], ["macos", "native-arm", "darwin-arm64"]]) {
    const result = needs?.[id]?.result;
    const interrupted = result === "abandoned" || result === "cancelled";
    if (interrupted) interruptions.push(result);
    else if (result !== "success") errors.push(id + ": job not successful");
    const evidence = needs?.[id]?.outputs ?? {};
    if (platform === "macos" && (armMajor === null || plan.arm_runner !== armRunner || plan.arm_os_major !== armMajor ||
        !(interrupted && absent(armOsVersion) || matchesArmVersion(armRunner, armMajor, armOsVersion)) ||
        (!absent(evidence.provenance) && evidence.provenance !== stamp))) {
      errors.push("invalid Apple Silicon runner provenance");
      continue;
    }
    for (const scenario of ["new-user", "update"]) {
      const leg = platform + "_" + scenario.replace("-", "_");
      const key = "summary_" + leg;
      const proof = evidence[platform === "windows" ? "provenance_" + leg : "provenance"];
      if (interrupted && absent(evidence[key]) && (platform === "macos" || absent(proof))) continue;
      const receipt = proof === stamp && verifiedReceipt(evidence[key], scenario, os, arm, plan, context);
      if (receipt) outputs[key] = receipt;
      else errors.push(leg + ": missing or invalid current receipt");
    }
  }
  const conclusion = errors.length ? "failure" : interruptions.includes("cancelled") ? "cancelled" : interruptions[0] ?? "success";
  return { ok: conclusion === "success", errors: [...errors, ...interruptions], outputs, conclusion };
}

function aggregateInputs() {
  try {
    return aggregate(JSON.parse(process.env.INSTALL_NEEDS), {
      candidate: process.env.GITHUB_SHA, template: process.env.TEMPLATE_COMMIT,
      runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, armRunner: process.env.ARM_RUNNER,
    });
  } catch {
    return { ok: false, errors: ["Invalid job metadata"], outputs: {}, conclusion: "failure" };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = aggregateInputs();
    const lines = Object.entries(result.outputs).map(([key, value]) => key + "=" + value);
    lines.push("record_conclusion=" + result.conclusion);
    appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
    if (result.ok) {
      console.log("Verified four current receipts: Windows and Apple Silicon × new user (23) and update (22).");
    } else {
      console.error(result.errors.join("; "));
      process.exitCode = 1;
    }
  } catch {
    console.error("Native installation aggregation failed.");
    process.exitCode = 1;
  }
}
