import type { Prisma } from "@/generated/prisma/client";
import {
  createBillingReader, renderBillingPublication, validBillingPublicationRequest,
} from "./billing-publication";
import { assessBillingPublication } from "./billing-publication-policy";
import { readSyntheticBillingShadowIn } from "./billing-shadow-store";
import { allowFixedSyntheticMetricsIn } from "./metrics-access";

type Request = {
  screen: "billing" | "dashboard";
  body: unknown;
  permissions: readonly string[];
  now: Date;
  owner: boolean;
  signal: AbortSignal;
};

export async function billingShadowMetricsIn(tx: Prisma.TransactionClient, request: Request) {
  const { screen, body, permissions, now, owner, signal } = request;
  if (!permissions.includes("billing.metrics") || (screen === "dashboard" && !permissions.includes("analytics.read"))) {
    return { status: 403 };
  }
  const asOf = now.getTime();
  const period = validBillingPublicationRequest(body, screen, asOf);
  if (period?.version !== 2 || process.env.STAGEKEEPER_BILLING_SHADOW !== "compare") return { status: 400 };
  const from = Date.parse(period.from + "T00:00:00+09:00");
  const until = Date.parse(period.until + "T00:00:00+09:00");
  const read = createBillingReader();
  const result = await read({
    scope: screen, body, permissions, asOf, signal, session: "active",
    legacy: () => { throw new Error("unexpected billing version"); },
    version2: async () => {
      const synthetic = !owner && process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER === "1"
        && await allowFixedSyntheticMetricsIn(tx);
      const publication = synthetic ? await readSyntheticBillingShadowIn(tx, { from, until, asOf }) : null;
      const current = publication ?? assessBillingPublication({
        organizationId: "unverified", environment: "production", from, until, asOf, generation: 1,
      });
      return renderBillingPublication(current, screen);
    },
  });
  return result ?? { status: 499 };
}
