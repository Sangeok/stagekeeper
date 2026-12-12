#!/usr/bin/env node
import path from "node:path";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readInstalledTemplate } from "../runtime/template-installation.mjs";
import { connectionInput, verifyTemplateSupport } from "../runtime/mcp-client.mjs";
import { safeTarget } from "../runtime/file-ownership.mjs";
import { gitRoot } from "../runtime/local-session.mjs";

const digest = fields => createHash("sha256").update(JSON.stringify(fields)).digest("hex");
const present = value => typeof value === "string" && value.length > 0;

function sameAudit(input, args, binding) {
  if (!present(input.agent_id) || input.tool_name !== "mcp__harness__agent_next") return true;
  const auditRole = input.agent_type === "doc-auditor" || input.agent_type?.endsWith(":doc-auditor");
  if (!auditRole && args.agent !== "doc-auditor") return true;
  if (!present(input.session_id) || args.agent !== "doc-auditor" || (args.entry && args.execution)) return false;
  const { entry, execution } = args;
  const scope = entry ? ["entry", entry.runId, entry.entryId, entry.slotId]
    : execution?.kind === "legacy" ? ["legacy", execution.runId, execution.node]
    : execution?.kind === "standalone" ? ["standalone"] : [];
  if (!scope.length || !scope.every(present)) return false;
  const common = path.dirname(gitRoot(input.cwd).directory);
  const directory = safeTarget(common, "harness/audit-bindings");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = safeTarget(directory, digest([input.session_id, input.agent_id]));
  const fingerprint = digest([binding.server, binding.project, ...scope]);
  try {
    writeFileSync(file, fingerprint, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== fingerprint.length || readFileSync(file, "utf8") !== fingerprint) return false;
  }
  return true;
}

const deny = permissionDecisionReason => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason } });

async function guard() {
  const chunks = []; let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 65536) throw new Error("Hook input is too large");
    chunks.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (input.hook_event_name !== "PreToolUse" || !/^mcp__harness__(agent_next|pipeline_next)$/.test(input.tool_name ?? "")) return {};
  if (typeof input.cwd !== "string" || !path.isAbsolute(input.cwd) || !input.tool_input || typeof input.tool_input !== "object" || Array.isArray(input.tool_input)) throw new Error("Invalid hook context");
  const args = { ...input.tool_input };
  const { installation, config } = readInstalledTemplate(input.cwd, "claude", input.tool_name.endsWith("__agent_next") ? args.agent : undefined);
  if (args.project != null && args.project !== config.project.slug || args.client != null && args.client !== "claude") throw new Error("Hook project or client differs from the installed checkout");
  const connection = connectionInput(input.cwd, { client: "claude" });
  await verifyTemplateSupport(connection);
  for (const field of ["entry", "execution", "agentRunId", "receipt"]) if (args[field] === null) delete args[field];
  if (!sameAudit(input, args, connection.binding)) {
    return deny("This audit cannot change its assignment or switch to standalone. Return to the main loop for fresh pipeline_next advice.");
  }
  if (args.agent === "doc-auditor" && args.entry && (args.key !== undefined || args.agentRunId === args.entry.runId)) {
    return deny("Keep the assigned audit entry. Omit key and never use the pipeline run ID as agentRunId. Return to the main loop if unsure.");
  }
  return { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: {
    ...args, client: "claude", installation, ...(config.project.slug ? { project: config.project.slug } : {}),
  } } };
}

try { console.log(JSON.stringify(await guard())); }
catch {
  console.log(JSON.stringify(deny("Template installation is unavailable, pending, modified or belongs to another checkout. Preserve files and run init before continuing.")));
}
