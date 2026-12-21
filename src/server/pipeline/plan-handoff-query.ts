import { createHash } from "node:crypto";
import { posix, win32 } from "node:path";
import { SLOT_FORMAT } from "@harness/app-core/pipeline/pipeline.mjs";
import { historyCutoff } from "@harness/app-core/plans/entitlement.mjs";
import { READ_OPTIONS, readProjectAccessIn } from "@/server/projects/api";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { ServerResult } from "@/server/result";
import { handoffIsLive } from "./run-rules";

export type PlanHandoff = {
  agent: string;
  agentRunId: string;
  entry: { runId: string; entryId: string; slotId: "plan" };
  version: number;
  templateReleaseId: string | null;
  noteSha256: string;
};

type HandoffState = { state: "current"; stamp: string } | { state: "stale" };

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function matchesPlanPath(note: string, path: string) {
  if (note === path) return true;
  if (Array.from(note).some(character => character.charCodeAt(0) < 32)) return false;
  if (posix.isAbsolute(note)) return posix.normalize(note) === note && note.endsWith(`/${path}`);
  const windowsPath = note.replaceAll("/", "\\");
  if (!/^[A-Za-z]:\\/.test(windowsPath) || win32.normalize(windowsPath) !== windowsPath
    || !windowsPath.endsWith(`\\${path.replaceAll("/", "\\")}`)) return false;
  return windowsPath.slice(3).split("\\").every(component =>
    !/[<>:"|?*]|[. ]$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(component));
}

export function planHandoffFor(db: PrismaClient, projectId: string, key: string, query: PlanHandoff):
  Promise<ServerResult<{ planHandoff: HandoffState }>> {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const access = await readProjectAccessIn(tx, projectId);
    if (!access.available) return { ok: false, reason: access.reason };
    const target = await readPlanHandoffIn(tx, projectId, key, query, historyCutoff(access.plan, new Date()));
    return { ok: true, item: { planHandoff: target ? { state: "current", stamp: target.stamp } : { state: "stale" } } };
  }, READ_OPTIONS);
}

export async function readPlanHandoffIn(tx: Prisma.TransactionClient, projectId: string, key: string, query: PlanHandoff, since: Date | null) {
  if (query.entry.slotId !== "plan" || !/^[A-Za-z0-9_-]+$/.test(key)) return null;
  const [item, otherItem] = await tx.boardItem.findMany({
    where: { projectId, discardedAt: null, backlogItem: { projectId, key } },
    orderBy: { proposedOn: "desc" },
    take: 2,
    select: { id: true, status: true, agent: true, proposedOn: true, updatedAt: true,
      backlogItem: { select: { removedAt: true } },
      run: { select: {
        id: true, boardItemId: true, entryId: true, node: true, enteredAt: true, closedAt: true, templateReleaseId: true,
        version: { select: { id: true, projectId: true, format: true, version: true, nodes: true } },
      } },
    },
  });
  const pipeline = item?.run;
  if (!item || item.proposedOn.getTime() === otherItem?.proposedOn.getTime() || item.backlogItem.removedAt
    || item.status !== "planning" || item.agent !== query.agent || !pipeline || pipeline.boardItemId !== item.id
    || pipeline.id !== query.entry.runId || pipeline.entryId !== query.entry.entryId || pipeline.node !== "plan" || pipeline.closedAt
    || pipeline.version.projectId !== projectId || pipeline.version.format !== SLOT_FORMAT || pipeline.version.version !== query.version
    || !pipeline.version.nodes.includes("plan") || pipeline.templateReleaseId !== query.templateReleaseId) return null;

  const [role, otherRole] = await tx.agentRun.findMany({
    where: { projectId, pipelineRunId: pipeline.id, pipelineEntryId: pipeline.entryId, closedAt: null },
    take: 2,
    select: { id: true, agent: true, key: true, openedAt: true, stepId: true, revision: true, templateReleaseId: true,
      pipelineNode: true, workRunId: true, workEntryId: true,
      steps: { where: { OR: [{ accepted: true }, { accepted: null }] }, orderBy: { at: "desc" }, take: 2,
        select: { id: true, stepId: true, outcome: true, note: true, at: true, receiptRevision: true } },
    },
  });
  if (!role || otherRole || role.id !== query.agentRunId || role.agent !== query.agent || role.key !== key
    || role.stepId !== "plan" || role.templateReleaseId !== query.templateReleaseId
    || role.pipelineNode !== null || role.workRunId !== null || role.workEntryId !== null
    || role.openedAt < pipeline.enteredAt || (since && role.openedAt < since)) return null;

  const [last, previous] = role.steps;
  const path = `docs/plans/${key}.md`;
  const note = last?.note?.trim();
  if (!last || !note || !matchesPlanPath(note, path) || digest(note) !== query.noteSha256
    || last.outcome !== "handoff" || last.stepId !== role.stepId || last.at < role.openedAt
    || last.at.getTime() === previous?.at.getTime() || !handoffIsLive(last.at, item.updatedAt)
    || (last.receiptRevision !== null && last.receiptRevision + 1 !== role.revision)) return null;
  if (await hasOtherPlanHandoffIn(tx, projectId, key)) return null;

  const stamp = digest(JSON.stringify([
    projectId, key, item.id, item.updatedAt, role.agent, pipeline.id, pipeline.entryId, pipeline.node, pipeline.enteredAt,
    pipeline.version.id, pipeline.version.version, pipeline.templateReleaseId, role.id, role.openedAt, role.revision,
    last.id, last.at, query.noteSha256,
  ]));
  return { boardItemId: item.id, path, stamp };
}

async function hasOtherPlanHandoffIn(tx: Prisma.TransactionClient, projectId: string, key: string) {
  const candidates = await tx.boardItem.findMany({
    where: { projectId, discardedAt: null, status: "planning", backlogItem: { projectId, key: { not: key }, removedAt: null },
      run: { closedAt: null, node: "plan", entryId: { not: null }, version: { projectId, format: SLOT_FORMAT },
        agentRuns: { some: { projectId, closedAt: null, steps: { some: { outcome: "handoff", OR: [{ accepted: true }, { accepted: null }] } } } },
      },
    },
    select: { id: true, agent: true, updatedAt: true, backlogItem: { select: { key: true,
      board: { where: { projectId, discardedAt: null }, orderBy: { proposedOn: "desc" }, take: 1, select: { id: true } },
    } }, run: { select: { boardItemId: true, entryId: true, agentRuns: {
      where: { projectId, closedAt: null },
      select: { agent: true, key: true, pipelineEntryId: true,
        steps: { where: { OR: [{ accepted: true }, { accepted: null }] }, orderBy: { at: "desc" }, take: 1,
          select: { outcome: true, at: true } },
      },
    } } } },
  });
  return candidates.some(candidate => {
    const run = candidate.run;
    return candidate.backlogItem.board[0]?.id === candidate.id && run?.boardItemId === candidate.id && run.agentRuns.some(role => {
      const last = role.steps[0];
      return role.agent === candidate.agent && role.key === candidate.backlogItem.key && role.pipelineEntryId === run.entryId
        && last?.outcome === "handoff" && handoffIsLive(last.at, candidate.updatedAt);
    });
  });
}
