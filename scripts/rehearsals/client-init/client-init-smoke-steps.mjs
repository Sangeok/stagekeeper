import { join } from "node:path";
import { existsSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { environmentFields } from "../support/gate-environment.mjs";

const SCENARIOS = ["new-user", "update"];
const SOURCES = ["github-branch", "export", "bundle"];
const RESULTS = ["pass", "fail", "skip"];
const NAME = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const TOKEN = /\b(?:hu|hs|ho)_[A-Za-z0-9_-]{43}\b/;

export async function assertGeneratedAgents(pluginRoot, repo, plan, workspaceAgents) {
  const current = join(pluginRoot, "lib", "plans", "limits.mjs");
  const source = existsSync(current) ? current : join(pluginRoot, "lib", "plans", "entitlement.mjs");
  const { limitsFor } = await import(pathToFileURL(source).href);
  const expected = [...workspaceAgents, ...limitsFor(plan).agents].map(agent => `${agent}.md`).sort();
  const directory = join(repo, ".claude", "agents");
  const actual = existsSync(directory) ? readdirSync(directory).filter(name => name.endsWith(".md")).sort() : [];
  const missing = expected.filter(name => !actual.includes(name));
  const unexpected = actual.filter(name => !expected.includes(name));
  if (missing.length || unexpected.length) throw new Error(`generated agents differ from the installed plugin's ${plan} entitlement: missing [${missing.join(", ")}], unexpected [${unexpected.join(", ")}]`);
}

export function usesTemplateReleases(version) {
  const [major, minor] = version.split(".").map(Number);
  return major > 0 || minor >= 6;
}

export function helperCommand(platform, pluginRoot, task, args = []) {
  if (platform === "win32") {
    return { file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(pluginRoot, "bin", "harness.ps1"), task, ...args] };
  }
  return { file: "node", args: [join(pluginRoot, "bin", `harness-${task}.mjs`), ...args] };
}

export function connectedDevice(output, server) {
  const line = output.split(/\r?\n/).map(text => text.trim()).filter(text => text.startsWith("{")).at(-1);
  let result = null;
  try { result = line ? JSON.parse(line) : null; } catch { result = null; }
  if (result?.state !== "connected") throw new Error("harness-connect --check did not report a connected device");
  if (result.server !== server.replace(/\/+$/, "")) throw new Error("harness-connect --check reported another server");
  if (result.source !== "env") throw new Error("harness-connect --check used a saved connection instead of the smoke's HARNESS_TOKEN");
  const { name, os } = result.device ?? {};
  if (typeof name !== "string" || !name || typeof os !== "string" || !os) throw new Error("harness-connect --check reported no device");
  return { name, os };
}

export function containsSecret(text, token) {
  if (typeof text !== "string") return false;
  return (typeof token === "string" && token.length > 0 && text.includes(token)) || TOKEN.test(text);
}

export function smokeResult(record = {}) {
  const failed = record.failure || (Array.isArray(record.steps) && record.steps.some(entry => entry?.result === "fail"));
  const explicit = Object.hasOwn(record, "result");
  const completedSteps = Array.isArray(record.steps) && record.steps.length > 0 && record.steps.every(entry => entry?.result === "pass");
  if (failed) return "fail";
  if (explicit) return RESULTS.includes(record.result) ? record.result : "fail";
  return completedSteps ? "pass" : "fail";
}

export function summarize(record = {}) {
  const summary = environmentFields(record);
  if (typeof record.os === "string" && NAME.test(record.os)) summary.os = record.os;
  if (SCENARIOS.includes(record.scenario)) summary.scenario = record.scenario;
  if (SOURCES.includes(record.pluginSource)) summary.pluginSource = record.pluginSource;
  if (COMMIT.test(record.pluginCommit ?? "")) summary.pluginCommit = record.pluginCommit;
  if (COMMIT.test(record.previousCommit ?? "")) summary.previousCommit = record.previousCommit;
  if (COMMIT.test(record.templatesCommit ?? "")) summary.templatesCommit = record.templatesCommit;
  if (Array.isArray(record.steps)) {
    summary.steps = record.steps.filter(entry => NAME.test(entry?.step ?? "") && RESULTS.includes(entry?.result)).map(entry => ({ step: entry.step, result: entry.result }));
  }
  if (typeof record.failure === "string" && NAME.test(record.failure)) summary.failure = record.failure;
  if (Number.isInteger(record.seconds) && record.seconds >= 0) summary.seconds = record.seconds;
  summary.result = smokeResult(record);
  return summary;
}
