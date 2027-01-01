import { timingSafeEqual } from "node:crypto";
import { purgeAccountDeletionRecords } from "@/server/account/api.server";
import {
  observeBillingShadow, reconcilePolarSubscriptions, runProductionBillingCandidate, runProductionBillingEvidence,
} from "@/server/billing/api.server";
import { maintainGitHubConnections } from "@/server/github/api.server";
import { observeOperation } from "@/server/operations/api.server";

export const runtime = "nodejs";
export const maxDuration = 300;

const headers = { "Cache-Control": "no-store" };

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

function maintenanceFailureReason(error: unknown) {
  try {
    const failure = record(error);
    const code = failure?.code;
    const meta = code === "P2010" ? record(failure?.meta) : undefined;
    const state = code === "P2010" ? record(record(meta?.driverAdapterError)?.cause)?.originalCode ?? meta?.code : code;
    switch (state) {
      case "55P03": return "sql-lock";
      case "57014": return "sql-cancelled";
      case "40P01": return "sql-deadlock";
      case "40001": case "P2034": return "transaction-conflict";
      case "42501": return "sql-permission";
      case "P2024": return "pool-timeout";
      case "P2028": return "transaction";
      case "P1001": case "P1002": case "P1017": return "connection";
    }
    if (typeof state === "string" && /^08[A-Z0-9]{3}$/.test(state)) return "connection";
    return code === "P2010" ? "sql-other" : "other";
  } catch {
    return "other";
  }
}

export function GET(request: Request): Promise<Response> {
  const startedAt = Date.now();
  return observeOperation("maintenance", request, async () => {
    const secret = process.env.CRON_SECRET;
    if (!secret || secret.length < 32) {
      return Response.json({ error: "Maintenance is not configured." }, { status: 503, headers });
    }
    const actual = Buffer.from(request.headers.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${secret}`);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return Response.json({ error: "Unauthorized." }, { status: 401, headers });
    }
    let stage = "github-connections";
    try {
      const result = await maintainGitHubConnections(false);
      if (!result.cleanupComplete) console.warn("GitHub repository cleanup has remaining work.", result);
      stage = "account-deletion-purge";
      await purgeAccountDeletionRecords();
      stage = "post-cleanup";
      try {
        const billing = await reconcilePolarSubscriptions();
        if (billing?.failed) console.warn("Polar subscription reconciliation has failures.", billing);
      } catch {
        console.error("Polar subscription reconciliation failed.");
      }
      const mode = process.env.STAGEKEEPER_BILLING_EVIDENCE_MODE;
      if (mode === "dry-run" || mode === "apply") {
        try {
          const evidence = await runProductionBillingEvidence(maxDuration * 1_000 - (Date.now() - startedAt));
          if (evidence.status === "complete" || evidence.status === "empty" || evidence.status === "dry-run") {
            console.info("Billing evidence reconciliation.", evidence);
          } else {
            console.warn("Billing evidence reconciliation.", evidence);
          }
        } catch {
          console.error("Billing evidence reconciliation failed.");
        }
      }
      if (process.env.STAGEKEEPER_BILLING_SHADOW === "compare") {
        try {
          const shadow = await observeBillingShadow();
          if (shadow) console.info("Billing shadow observation.", shadow);
        } catch {
          console.error("Billing shadow observation failed.");
        }
      }
      if (mode === "apply" && process.env.STAGEKEEPER_BILLING_CANDIDATE === "collect") {
        try {
          const candidate = await runProductionBillingCandidate(maxDuration * 1_000 - (Date.now() - startedAt));
          if (candidate.status === "applied" || candidate.status === "unchanged") {
            console.info("Billing candidate collection.", candidate);
          } else {
            console.warn("Billing candidate collection.", candidate);
          }
        } catch {
          console.error("Billing candidate collection failed.");
        }
      }
      return Response.json(result, { headers });
    } catch (error) {
      console.error("Maintenance request failed.", { stage, reason: maintenanceFailureReason(error) });
      return Response.json({ error: "GitHub repository maintenance failed." }, { status: 500, headers });
    }
  });
}
