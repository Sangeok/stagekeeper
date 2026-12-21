import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { REPORT_AGENTS } from "../../lib/plans/limits.mjs";
import { isExactFilePath, readPathForm } from "../role-files.mjs";
import { verifiedArtifactAtCommit } from "../verifier-dispatch.mjs";

const validKey = value => typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
const validId = value => typeof value === "string" && value.length > 0;
const validCommit = value => typeof value === "string" && /^[a-f0-9]{7,40}$/.test(value);

export function qaBoardInputs(config, key, board, targetCommit) {
  if (!validKey(key) || board?.backlogItem?.key !== key) return {};
  const planPath = `docs/plans/${key}.md`;
  const plan = board.planPath === planPath && validCommit(board.planCommit) ? { path: planPath, commit: board.planCommit } : undefined;
  const agent = board.agent;
  const developer = typeof agent === "string" && /^[a-z][a-z0-9-]*$/.test(agent) && agent !== "main-loop" && !REPORT_AGENTS.includes(agent)
    && (agent === "dev" || config?.workspaces?.some(workspace => workspace.agent === agent));
  const report = developer && Array.isArray(board.reports)
    ? board.reports.findLast(value => value?.actor === agent && value.agentRunId)
    : undefined;
  const reportPath = `docs/agents/${agent}/${key}.md`;
  const implementationReport = report && validId(report.agentRunId) && report.path === reportPath
    && validId(board.id) && report.boardItemId === board.id && report.qa == null && report.isAcceptance !== true
    && validCommit(report.commit) && validCommit(targetCommit) && targetCommit.startsWith(report.commit)
    ? { path: reportPath, commit: targetCommit } : undefined;
  const reportPaths = Array.isArray(board.reports) ? board.reports.map(value => value?.path) : [];
  const recordedPaths = [board.planPath, ...reportPaths];
  const scenario = config?.qa?.scenariosPath;
  const scenarioConflict = typeof scenario === "string" && recordedPaths.some(file => typeof file === "string"
    && path.posix.normalize(file.replaceAll("\\", "/")).toLowerCase() === scenario.toLowerCase());
  return { plan, implementationReport, scenarioConflict };
}

function qaScenarioPath(relative, key, boardInputs) {
  if (readPathForm(relative) !== "relative" || boardInputs?.scenarioConflict) return undefined;
  const name = relative.toLowerCase();
  const itemArtifact = /^docs\/(?:agents\/[a-z][a-z0-9-]*|plans)\/([a-z0-9_-]+)\.md$/.exec(name)?.[1];
  if (itemArtifact && (itemArtifact === key.toLowerCase() || /-\d+$/.test(itemArtifact))) return undefined;
  if (/(?:^|\/)(?:\.git|\.codex|\.claude)(?:\/|$)/.test(name)
    || /^(?:harness(?:\.lock)?\.json|\.mcp\.json|claude\.md|docs\/harness\/codex-(?:runbook\.md|package\.json))$/.test(name)
    || /^docs\/agents\/(?:doc-auditor\/audit-log|feature-scout\/scouting-log)\.md$/.test(name)) return undefined;
  return relative;
}

function confirmedPath(root, fileBroker, relative) {
  if (readPathForm(relative) !== "relative") return undefined;
  const target = path.join(root, relative);
  if (!isExactFilePath(target, target) || path.relative(root, target).split(path.sep).join("/") !== relative) return undefined;
  try {
    if (fileBroker.resolveRead(target) !== target) return undefined;
    let current = target;
    while (true) {
      try {
        const stat = lstatSync(current);
        if (realpathSync.native(current) !== current) return undefined;
        if (current === target) return stat.isFile() && stat.nlink === 1 ? { target, present: true } : undefined;
        return stat.isDirectory() ? { target, present: false } : undefined;
      } catch (error) {
        if (error.code !== "ENOENT" || current === root) return undefined;
        current = path.dirname(current);
      }
    }
  } catch {
    return undefined;
  }
}

export function qaInputPaths(input, dispatch, boardInputs, fileBroker) {
  const { key, entry } = dispatch;
  if ((dispatch.roleClient ?? input.client) !== "codex" || dispatch.agent !== "qa-verifier" || dispatch.commitHandoff
    || !validKey(key) || dispatch.agentKey !== key || entry?.slotId !== "qa" || !validId(entry.entryId) || !validId(entry.runId)
    || !input.config?.qa || typeof fileBroker?.resolveRead !== "function") return undefined;
  const root = input.binding.root;
  const confirm = relative => confirmedPath(root, fileBroker, relative);
  const paths = {
    configuration: confirm("harness.json"),
    runbook: confirm("docs/harness/codex-runbook.md"),
    scenarios: confirm(qaScenarioPath(input.config.qa.scenariosPath, key, boardInputs)),
    plan: confirm(boardInputs?.plan?.path),
    implementationReport: confirm(boardInputs?.implementationReport?.path),
  };
  for (const name of ["plan", "implementationReport"]) {
    const reference = boardInputs?.[name];
    if (paths[name] && !verifiedArtifactAtCommit(root, reference.path, reference.commit, paths[name].present)) delete paths[name];
  }
  return Object.freeze(Object.fromEntries(Object.entries(paths).flatMap(([name, file]) => file ? [[name, file.target]] : [])));
}

export const qaInputInstructions = "\nFor this QA run, the required inputs in qaInputPaths are configuration, runbook, scenarios, plan and implementationReport. After agent_next and before verifying, pass each provided absolute path unchanged to mcp__harness__role_file_read. Use this input list when role instructions refer to the required files. Start each file at line 1 and follow nextLine until null. If a required key is missing or any required file cannot be read completely, report the input label and the blocker in the current server procedure. Do not guess a path, recombine a supplied path with the repository or docs directory, or claim verification passed with a missing input. For optional documents, first confirm the file in an allowed directory using role_file_list, then read its listed path. Refer to the required inputs by label in reports.";
