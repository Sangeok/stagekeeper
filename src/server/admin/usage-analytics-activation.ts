import { Prisma } from "@/generated/prisma/client";
import { acceptanceAtSql, completionAtSql } from "./item-run-evidence";
import { metricsContext, metricsItemScope, type MetricsPeriod } from "./metrics-access";
import { usageSignups } from "./usage-analytics-context";

type UsageActivation = {
  activation: { eligible: number; activated: number; observing: number; rate: number | null };
  journey: {
    connected: number; registered: number; both: number; deviceFirst: number; projectFirst: number; sameTime: number;
    registeredThenActivated: number; completed: number; accepted: number;
    medianMs: { connected: number | null; registered: number | null; activated: number | null; completed: number | null; accepted: number | null };
  };
  segments: {
    dimension: "plan" | "client"; label: "free" | "pro" | "max" | "claude" | "codex" | "unknown";
    activated: number; completed: number; accepted: number;
  }[];
};

export const usageActivationEvidence = Prisma.sql`
  observed AS (
    SELECT signups.id, signups.joined_at, signups.joined_at + INTERVAL '168 hours' AS window_end
    FROM signups CROSS JOIN bounds WHERE signups.joined_at + INTERVAL '168 hours' <= bounds.as_of
  ), connection_evidence AS (
    SELECT observed.id, token."createdAt" AS at
    FROM observed
    JOIN "UserToken" token ON token."userId" = observed.id AND token."parentTokenId" IS NULL
    LEFT JOIN "DeviceConnectRequest" receipt ON receipt."tokenId" = token.id AND receipt."userId" = observed.id AND receipt.state = 'received'
    WHERE (receipt.id IS NOT NULL OR (token."deviceOs" IS NOT NULL AND token."usageTrackingStartedAt" IS NOT NULL))
      AND token."createdAt" >= observed.joined_at AND token."createdAt" < observed.window_end
    UNION ALL
    SELECT observed.id, evidence.at
    FROM observed
    JOIN "UsageAccountDay" evidence ON evidence."userId" = observed.id AND evidence.kind = 'connected'
    WHERE evidence.at >= observed.joined_at AND evidence.at < observed.window_end
  ), connections AS (
    SELECT id, MIN(at) AS connected_at FROM connection_evidence GROUP BY id
  ), registrations AS (
    SELECT observed.id, MIN(project."createdAt") AS registered_at
    FROM observed JOIN "Project" project ON project."ownerUserId" = observed.id
    WHERE project."createdAt" >= observed.joined_at AND project."createdAt" < observed.window_end
    GROUP BY observed.id
  )
`;

export const usageObservedItemScope = Prisma.sql`
  ${metricsItemScope}
  JOIN observed ON observed.id = project."ownerUserId"
  WHERE item."createdAt" >= observed.joined_at AND item."createdAt" < observed.window_end
`;

export async function readUsageActivationIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: readonly number[]) {
  const firstBefore = Prisma.sql`item.window_end`;
  const [result] = await tx.$queryRaw<{ data: UsageActivation }[]>`
    WITH ${metricsContext(period, exclusions)},
    signups AS (${usageSignups}),
    ${usageActivationEvidence}, started_items AS (
      SELECT observed.id AS owner_id, observed.window_end, project.id AS "projectId", item.id,
        item."boardItemId", item."createdAt", item."enteredAt", item."closedAt", item."entryId", item."modelOwnerClient",
        backlog.key, version.format, 'accept' = ANY(version.nodes) AS "hasAcceptance"
      ${usageObservedItemScope}
    ), first_items AS (
      SELECT DISTINCT ON (item.owner_id) item.owner_id, item."createdAt" AS activated_at,
        CASE WHEN snapshot.plan IN ('free', 'pro', 'max') THEN snapshot.plan ELSE 'unknown' END AS plan,
        CASE WHEN item."modelOwnerClient" IN ('claude', 'codex') THEN item."modelOwnerClient" ELSE 'unknown' END AS client
      FROM started_items item
      LEFT JOIN "UsageRunPlan" snapshot ON snapshot."runId" = item.id AND snapshot.at = item."createdAt"
      ORDER BY item.owner_id, item."createdAt", item.id COLLATE "C"
    ), item_completions AS (
      SELECT item.*, (${completionAtSql(period.asOf, firstBefore)}) AS completed_at
      FROM started_items item CROSS JOIN bounds WHERE item."closedAt" <= bounds.as_of
    ), item_acceptances AS (
      SELECT owner_id, completed_at, (${acceptanceAtSql(period.asOf, Prisma.sql`FALSE`, firstBefore)}) AS accepted_at
      FROM item_completions item WHERE completed_at IS NOT NULL
    ), outcomes AS (
      SELECT owner_id, MIN(completed_at) AS completed_at, MIN(accepted_at) AS accepted_at
      FROM item_acceptances GROUP BY owner_id
    ), journeys AS (
      SELECT observed.joined_at, connections.connected_at, registrations.registered_at, first_item.activated_at,
        outcomes.completed_at, outcomes.accepted_at, first_item.plan, first_item.client
      FROM observed
      LEFT JOIN connections USING (id)
      LEFT JOIN registrations USING (id)
      LEFT JOIN first_items first_item ON first_item.owner_id = observed.id
      LEFT JOIN outcomes ON outcomes.owner_id = observed.id
    ), journey_totals AS (
      SELECT COUNT(*) AS eligible, COUNT(activated_at) AS activated, COUNT(connected_at) AS connected,
        COUNT(registered_at) AS registered, COUNT(*) FILTER (WHERE connected_at IS NOT NULL AND registered_at IS NOT NULL) AS both_steps,
        COUNT(*) FILTER (WHERE connected_at < registered_at) AS device_first,
        COUNT(*) FILTER (WHERE registered_at < connected_at) AS project_first,
        COUNT(*) FILTER (WHERE connected_at = registered_at) AS same_time,
        COUNT(*) FILTER (WHERE registered_at <= activated_at) AS registered_then_activated,
        COUNT(completed_at) AS completed, COUNT(accepted_at) AS accepted,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM connected_at - joined_at) * 1000) AS connection_median,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM registered_at - joined_at) * 1000) AS registration_median,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM activated_at - joined_at) * 1000) AS activation_median,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM completed_at - joined_at) * 1000) AS completion_median,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM accepted_at - joined_at) * 1000) AS acceptance_median
      FROM journeys
    ), segments AS (
      SELECT segment.dimension, segment.label, COUNT(*) AS activated,
        COUNT(completed_at) AS completed, COUNT(accepted_at) AS accepted
      FROM journeys
      CROSS JOIN LATERAL (VALUES ('plan', journeys.plan), ('client', journeys.client)) AS segment(dimension, label)
      WHERE activated_at IS NOT NULL
      GROUP BY segment.dimension, segment.label
    )
    SELECT jsonb_build_object(
      'activation', jsonb_build_object('eligible', eligible, 'activated', activated,
        'observing', (SELECT COUNT(*) FROM signups) - eligible, 'rate', activated::numeric / NULLIF(eligible, 0)),
      'journey', jsonb_build_object('connected', connected, 'registered', registered, 'both', both_steps,
        'deviceFirst', device_first, 'projectFirst', project_first, 'sameTime', same_time,
        'registeredThenActivated', registered_then_activated, 'completed', completed, 'accepted', accepted,
        'medianMs', jsonb_build_object('connected', connection_median, 'registered', registration_median,
          'activated', activation_median, 'completed', completion_median, 'accepted', acceptance_median)),
      'segments', COALESCE((SELECT jsonb_agg(jsonb_build_object('dimension', dimension, 'label', label,
        'activated', segments.activated, 'completed', segments.completed, 'accepted', segments.accepted)
        ORDER BY dimension, label) FROM segments), '[]'::jsonb)
    ) AS data
    FROM journey_totals
  `;
  if (!result) throw new Error("Usage activation unavailable");
  return result.data;
}
