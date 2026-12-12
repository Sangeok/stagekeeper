import type { PrismaClient } from "@/generated/prisma/client";
import type { PolarGateway } from "./polar";

export const DELIVERY_RETENTION_MS = 7 * 24 * 60 * 60_000;
export type WebhookOutcome = "applied" | "ignored" | "duplicate" | "rejected";
type DeliveryStore = Pick<PrismaClient, "polarWebhookDelivery" | "user">;

export async function processPolarWebhook(
  deps: { db: DeliveryStore; gateway: Pick<PolarGateway, "verifyWebhook">; sync: (userId: string) => Promise<unknown> },
  input: { body: string; headers: Record<string, string>; now: Date },
): Promise<WebhookOutcome> {
  const check = await deps.gateway.verifyWebhook(input.body, input.headers);
  if (check.kind === "invalid") return "rejected";
  if (check.kind === "unknown") return "ignored";
  const id = input.headers["webhook-id"];
  if (!id) return "rejected";
  if (await deps.db.polarWebhookDelivery.findUnique({ where: { id }, select: { id: true } })) return "duplicate";
  const known = check.userId ? await deps.db.user.findUnique({ where: { id: check.userId }, select: { id: true } }) : null;
  if (known) await deps.sync(known.id);
  await deps.db.polarWebhookDelivery.createMany({
    data: [{ id, expiresAt: new Date(input.now.getTime() + DELIVERY_RETENTION_MS) }], skipDuplicates: true,
  });
  return known ? "applied" : "ignored";
}

export async function purgeWebhookDeliveries(db: Pick<PrismaClient, "polarWebhookDelivery">, now: Date): Promise<number> {
  return (await db.polarWebhookDelivery.deleteMany({ where: { expiresAt: { lt: now } } })).count;
}
