import { Prisma } from "@/generated/prisma/client";
import { metricsDay } from "./metrics-access";

export const usageSignups = Prisma.sql`
  SELECT account.id, account."createdAt" AS joined_at, ${metricsDay(Prisma.sql`account."createdAt"`)} AS joined_day
  FROM eligible_accounts account
  CROSS JOIN bounds
  WHERE account."createdAt" >= bounds.from_at AND account."createdAt" < bounds.until_at
    AND account."createdAt" <= bounds.as_of
`;
