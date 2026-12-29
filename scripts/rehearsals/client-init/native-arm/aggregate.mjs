import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inventories, readSummary } from "./validate.mjs";
import { expectedArmMajor, matchesArmVersion } from "./runner-policy.mjs";

const sha = /^[a-f0-9]{40}$/;
const version = /^\d+\.\d+\.\d+$/;
const number = /^[1-9]\d*$/;

export function aggregate(needs, context) {
  const plan = needs?.plan?.outputs ?? {};
  const armRunner = context.armRunner;
  const armMajor = expectedArmMajor(armRunner);
  const armOsVersion = needs?.["native-arm"]?.outputs?.arm_os_version;
  const errors = [], outputs = {};
  if (!sha.test(context.candidate ?? "") || !sha.test(context.template ?? "") ||
      !sha.test(plan.previous ?? "") || !version.test(plan.version ?? "") ||
      !number.test(context.runId ?? "") || !number.test(context.attempt ?? "")) errors.push("invalid provenance");
  if (armMajor === null || plan.arm_runner !== armRunner || plan.arm_os_major !== armMajor ||
      !matchesArmVersion(armRunner, armMajor, armOsVersion)) errors.push("invalid Apple Silicon runner provenance");
  for (const id of ["plan","native-windows","native-arm"]) {
    if (needs?.[id]?.result !== "success") errors.push(id + ": job not successful");
  }
  const stamp = [context.runId, context.attempt, context.candidate].join(":");
  for (const [platform,id,os] of [["windows","native-windows","win32-x64"],["macos","native-arm","darwin-arm64"]]) {
    const evidence = needs?.[id]?.outputs ?? {};
    for (const scenario of ["new-user","update"]) {
      const leg = platform + "_" + scenario.replace("-", "_");
      const key = "summary_" + leg;
      const proof = evidence[platform === "windows" ? "provenance_" + leg : "provenance"];
      const record = readSummary(evidence[key], os, { armRunner, armMajor });
      if (proof !== stamp || !record || (platform === "macos" && record.osVersion !== armOsVersion) || record.scenario !== scenario || record.pluginCommit !== context.candidate ||
          record.templatesCommit !== context.template || record.pluginVersion !== plan.version || !version.test(record.clientVersion ?? "") ||
          (scenario === "update" ? record.previousCommit !== plan.previous : Object.hasOwn(record,"previousCommit")) ||
          record.result !== "pass" || Object.hasOwn(record,"failure") || inventories[scenario].length !== record.steps.length ||
          inventories[scenario].some((step,index) => step !== record.steps[index].step || record.steps[index].result !== "pass")) {
        errors.push(leg + ": missing or invalid current receipt");
      } else outputs[key] = JSON.stringify(record);
    }
  }
  return { ok: errors.length === 0, errors, outputs: errors.length === 0 ? outputs : {} };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = aggregate(JSON.parse(process.env.INSTALL_NEEDS), {
      candidate: process.env.GITHUB_SHA, template: process.env.TEMPLATE_COMMIT,
      runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, armRunner: process.env.ARM_RUNNER,
    });
    if (!result.ok) throw new Error(result.errors.join("; "));
    for (const [key,value] of Object.entries(result.outputs)) {
      appendFileSync(process.env.GITHUB_OUTPUT,key + "=" + value + "\n");
    }
    console.log("Verified four current receipts: Windows and Apple Silicon × new user (23) and update (22).");
  } catch (error) {
    console.error(error instanceof SyntaxError ? "Invalid job metadata" : error.message);
    process.exitCode = 1;
  }
}
