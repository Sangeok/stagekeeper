import type { PrismaClient } from "@/generated/prisma/client";
import type { PolarGateway } from "./polar";

export async function grantFirstPaymentPasses(
  db: Pick<PrismaClient, "usageResetPass">,
  gateway: Pick<PolarGateway, "firstPaidOrderId">,
  userId: string,
) {
  const grantKey = "first_payment";
  const issued = await db.usageResetPass.findUnique({
    where: { userId_grantKey_position: { userId, grantKey, position: 1 } },
    select: { id: true },
  });
  if (issued) return;
  const orderId = await gateway.firstPaidOrderId(userId);
  if (!orderId) return;
  await db.usageResetPass.createMany({
    data: [1, 2, 3].map(position => ({ userId, source: grantKey, grantKey, position, orderId })),
    skipDuplicates: true,
  });
}
