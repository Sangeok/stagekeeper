import path from "node:path";
import { residentRoleReportPath } from "./report-artifacts.mjs";
import { isExactFilePath } from "./role-files.mjs";

const verifierSlots = new Map([["impl-verifier", "impl-verify"], ["qa-verifier", "qa"]]);
const scoutSlot = /^(?:scout|feature-scout(?:#(?:[2-9]|[1-9][0-9]+))?)$/;
const hasId = value => typeof value === "string" && value.length > 0;

function boundSlot(entry, execution) {
  if (entry != null) return execution == null && hasId(entry.runId) && hasId(entry.entryId) ? entry.slotId : null;
  return execution?.kind === "legacy" && hasId(execution.runId) ? execution.node : null;
}

export function isRequiredFileInput(root, target, config, planPath) {
  const known = [config?.qa?.scenariosPath, planPath, ...(config?.workspaces ?? []).map(workspace => workspace.knowledge)];
  const canonicalTarget = target.normalize("NFC").toLowerCase();
  return known.some(file => typeof file === "string" && path.resolve(root, file).normalize("NFC").toLowerCase() === canonicalTarget);
}

export function roleFileAbsencePolicy(input, dispatch, roleClient, tools, permission) {
  const { agent, key, agentKey, entry, execution } = dispatch;
  const root = input.binding.root;
  if (roleClient !== "codex" || (input.client !== undefined && input.client !== roleClient) || dispatch.commitHandoff != null
    || typeof root !== "string" || !path.isAbsolute(root) || !tools.includes("role_file_read") || typeof permission !== "function") return null;
  const slot = boundSlot(entry, execution), scout = agent === "feature-scout";
  let relative, stage, instructions;
  if (scout) {
    const standalone = key == null && entry == null && execution?.kind === "standalone";
    if (agentKey != null || (!standalone && (typeof slot !== "string" || !scoutSlot.test(slot)))) return null;
    relative = residentRoleReportPath(agent);
    stage = "start";
    instructions = `\nAt the current start step, read the optional previous ${relative} using its exact absolute path. If the first page returns exists:false, skip the previous log and continue the current scouting procedure. The helper owns the log and you have no permission to write it.`;
  } else {
    const reportSlot = verifierSlots.get(agent) ?? (input.config?.workspaces?.some(workspace => workspace.agent === agent) ? "implement" : null);
    if (!reportSlot || slot !== reportSlot || !/^[a-z][a-z0-9-]*$/.test(agent) || typeof key !== "string" || !/^[A-Za-z0-9_-]+$/.test(key)
      || agentKey !== key || !tools.includes("role_file_write")) return null;
    relative = `docs/agents/${agent}/${key}.md`;
    stage = "report";
    instructions = `\nWhen the current report step asks you to prepare ${relative}, read its exact absolute path. If the first page returns exists:false, create the required report with role_file_write and expectedHash:null. For an existing file use its current hash. Follow the current step's handoff and submission instructions. This response grants no additional write permissions and does not replace any required input.`;
  }
  const target = path.join(root, relative), access = scout ? "read" : "write";
  if (isRequiredFileInput(root, target, input.config, dispatch.planPath) || permission(target) !== access) return null;
  return {
    target,
    instructions,
    allowsStep: response => response.done === false && response.step === stage && response.agentRunId === response.receipt.runId
      && (entry ? response.execution == null : response.entry == null),
    allowsRead: args => (args.startLine === undefined || args.startLine === 1) && args.maxLines !== null
      && isExactFilePath(args.path, target) && permission(target) === access,
  };
}
