import { needsAgentActivity, runnerSignalAt, runnerStatus } from "@harness/app-core/execution/runner-status.mjs";
import type { Prisma } from "@/generated/prisma/client";
import { readLastAgentActivityIn } from "@/server/runners/api";
import { readAccountUsageIn } from "@/server/usage/api";
import type { z } from "zod";
import type { runQuerySchema } from "./inputs";
import { readItemRunsIn } from "./item-run";
import { agentActivityIn, type RunKind, type RunRef } from "./run-evidence";
import { readWorkRunsIn } from "./work-run";

type DB = Prisma.TransactionClient;
type Query = z.infer<typeof runQuerySchema>;
const pageSize = 20;

async function readPageIn(tx: DB, projectId: string, requestedPage: number) {
  const rows = await tx.$queryRaw<{ kind: RunKind | null; ref: string | null; total: number; page: number }[]>`
    WITH runs AS (
      SELECT 'item' AS kind, item.id AS ref, item."createdAt", item."closedAt"
      FROM "PipelineRun" item
      JOIN "BoardItem" board ON board.id = item."boardItemId" AND board."projectId" = ${projectId}
      JOIN "BacklogItem" backlog ON backlog.id = board."backlogItemId" AND backlog."projectId" = board."projectId"
      JOIN "PipelineVersion" version ON version.id = item."versionId" AND version."projectId" = board."projectId"
      WHERE item.id ~ '^[A-Za-z0-9_-]{1,96}$'
      UNION ALL
      SELECT 'work', work.id, work."createdAt", work."closedAt"
      FROM "PipelineWorkRun" work
      JOIN "PipelineVersion" version ON version.id = work."versionId" AND version."projectId" = work."projectId"
      WHERE work."projectId" = ${projectId} AND work.id ~ '^[A-Za-z0-9_-]{1,96}$'
    ), bounds AS (
      SELECT COUNT(*)::integer AS total,
        LEAST(${requestedPage}, GREATEST(1, CEIL(COUNT(*) / ${pageSize}::numeric)))::integer AS page
      FROM runs
    )
    SELECT bounds.total, bounds.page, selected.kind, selected.ref
    FROM bounds
    LEFT JOIN LATERAL (
      SELECT * FROM runs
      ORDER BY "closedAt" IS NOT NULL, "createdAt" DESC, kind COLLATE "C", ref COLLATE "C"
      LIMIT ${pageSize} OFFSET (bounds.page - 1) * ${pageSize}
    ) selected ON TRUE
    ORDER BY selected."closedAt" IS NOT NULL, selected."createdAt" DESC, selected.kind COLLATE "C", selected.ref COLLATE "C"
  `;
  const { total, page } = rows[0];
  const refs = rows.flatMap(({ kind, ref }): RunRef[] => kind && ref ? [{ kind, ref }] : []);
  return { total, page, refs };
}

type Runner = { mode: string; state: string; seenAt: Date; idleSince: Date | null };
const runnerStates = ["idle", "working", "waiting", "stopped"] as const;
type RunnerActivity = typeof runnerStates[number] | "unknown";

function reportedActivity(state: string | undefined): RunnerActivity {
  return runnerStates.find(activity => activity === state) ?? "unknown";
}

async function readRunnerIn(tx: DB, projectId: string, runner: Runner | null, asOf: Date) {
  const activity = reportedActivity(runner?.state);
  if (!runner || !["session", "resident"].includes(runner.mode) || activity === "unknown")
    return { status: "unknown", signalAt: null, activity: "unknown" };
  const lastActivity = needsAgentActivity(runner) ? await readLastAgentActivityIn(tx, projectId) : null;
  return { status: runnerStatus(runner, lastActivity, asOf), signalAt: runnerSignalAt(runner, lastActivity), activity };
}

export async function listRuns(tx: DB, { memberRef, supportId, page: requestedPage, withDiagnostics }: Query, asOf: Date) {
  const project = await tx.project.findFirst({
    where: { id: supportId, ownerUserId: memberRef },
    select: { workAutomationPaused: true, runner: { select: { mode: true, state: true, seenAt: true, idleSince: true } } },
  });
  if (!project) return null;
  const { activity: runnerActivity, ...runnerSummary } = await readRunnerIn(tx, supportId, project.runner, asOf);
  const runner = withDiagnostics ? { ...runnerSummary, activity: runnerActivity } : runnerSummary;
  const { total, page, refs } = await readPageIn(tx, supportId, requestedPage);
  const base = { version: 1, asOf, memberRef, supportId, automationPaused: project.workAutomationPaused, runner, total, page, pageSize };
  if (!refs.length) return { ...base, items: [] };
  const activity = await agentActivityIn(tx, supportId, refs, asOf);
  const capped = (await readAccountUsageIn(tx, memberRef, asOf)).reached;
  const idsOf = (kind: RunKind) => refs.filter(row => row.kind === kind).map(row => row.ref);
  const items = await readItemRunsIn(tx, supportId, memberRef, idsOf("item"), activity, capped, asOf);
  const work = await readWorkRunsIn(tx, supportId, memberRef, idsOf("work"), activity, capped, asOf);
  const byRef = new Map([...items, ...work].map(run => [run.kind + "/" + run.ref, run]));
  return {
    ...base,
    items: refs.map(({ kind, ref }) => {
      const run = byRef.get(kind + "/" + ref);
      if (!run) throw new Error("Run unavailable");
      return run;
    }),
  };
}
