import { timingSafeEqual } from "node:crypto";
import { purgeAccountDeletionRecords } from "@/server/account/api.server";
import { reconcilePolarSubscriptions } from "@/server/billing/api.server";
import { maintainGitHubConnections } from "@/server/github/api.server";
import { observeOperation } from "@/server/operations/api.server";

export const runtime = "nodejs";
export const maxDuration = 300;

const headers = { "Cache-Control": "no-store" };

export function GET(request: Request): Promise<Response> {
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
      return Response.json(result, { headers });
    } catch {
      return Response.json({ error: "GitHub repository maintenance failed." }, { status: 500, headers });
    }
  });
}
