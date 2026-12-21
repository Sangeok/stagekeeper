import { Prisma } from "@/generated/prisma/client";
import { SLOT_FORMAT } from "@harness/app-core/pipeline/pipeline.mjs";

export const automaticAssignmentSql = Prisma.sql`
  LEFT JOIN "PipelineWorkRun" source ON source.id = item."sourceWorkRunId" AND source."projectId" = project.id
    AND source."assignedBoardItemId" = board.id
    AND item."createdAt" >= source."createdAt" AND (source."closedAt" IS NULL OR item."createdAt" <= source."closedAt")
`;

export function completionAtSql(asOf: Date, firstBefore?: Prisma.Sql) {
  const timestamp = firstBefore ? Prisma.sql`MIN(event.at)` : Prisma.sql`MAX(event.at)`;
  return Prisma.sql`
    SELECT ${timestamp} FROM "TransitionEvent" event
    WHERE item."closedAt" IS NOT NULL AND event."boardItemId" = item."boardItemId"
      AND event.actor = 'pipeline' AND (event."actorId" = item.id OR event."actorId" IS NULL)
      AND event.note = 'pipeline-completed:' || item.id
      AND event.at BETWEEN GREATEST(item."createdAt", item."enteredAt") AND ${asOf}
      ${firstBefore ? Prisma.sql`AND event.at < ${firstBefore}` : Prisma.empty}
  `;
}

export function acceptanceAtSql(asOf: Date, currentAcceptance = Prisma.sql`FALSE`, firstBefore?: Prisma.Sql) {
  const timestamp = firstBefore ? Prisma.sql`MIN(evidence.at)` : Prisma.sql`MAX(evidence.at)`;
  const beforeCutoff = firstBefore ? Prisma.sql`AND report.at < ${firstBefore}` : Prisma.empty;
  return Prisma.sql`
    SELECT ${timestamp} FROM (
      SELECT report.at FROM "AgentRun" agent
      JOIN "Report" report ON report."agentRunId" = agent.id AND report."boardItemId" = item."boardItemId"
      WHERE item."hasAcceptance" AND agent."projectId" = item."projectId" AND agent."pipelineRunId" = item.id
        AND agent."workRunId" IS NULL AND agent.key = item.key AND agent.agent = 'main-loop'
        AND agent."openedAt" BETWEEN item."createdAt" AND report.at
        AND (agent."closedAt" IS NULL OR report.at <= agent."closedAt")
        AND report."isAcceptance" AND report.actor = 'main-loop'
        AND (NOT (${currentAcceptance}) OR (item.format = ${SLOT_FORMAT} AND agent."pipelineEntryId" = item."entryId")
          OR (item.format IS NULL AND agent."pipelineNode" = 'accept'))
        AND report.at BETWEEN (CASE WHEN ${currentAcceptance} THEN item."enteredAt" ELSE item."createdAt" END)
          AND LEAST(item."closedAt", ${asOf})
        ${beforeCutoff}
      UNION ALL
      SELECT report.at FROM "PipelineAcceptanceLink" link
      JOIN "Report" report ON report.id = link."reportId" AND report."boardItemId" = item."boardItemId"
      WHERE item."hasAcceptance" AND link."pipelineRunId" = item.id
        AND link."closedAt" = item."closedAt" AND link."closedAt" <= ${asOf}
        AND report."agentRunId" IS NULL AND report."isAcceptance" AND report.actor = 'main-loop'
        AND report.at BETWEEN item."createdAt" AND link."closedAt"
        ${beforeCutoff}
    ) evidence
  `;
}
