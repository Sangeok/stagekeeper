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
    try {
      const result = await maintainGitHubConnections(false);
      if (!result.cleanupComplete) console.warn("GitHub repository cleanup has remaining work.", result);
      await purgeAccountDeletionRecords();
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
    } catch {
      return Response.json({ error: "GitHub repository maintenance failed." }, { status: 500, headers });
    }
  });
}
