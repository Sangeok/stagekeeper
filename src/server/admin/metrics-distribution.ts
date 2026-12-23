import { Prisma } from "@/generated/prisma/client";

export type Distribution = { count: number; meanMs: number | null; medianMs: number | null; p95Ms: number | null };
export type Breakdown = {
  dimension: "role" | "client" | "requested" | "observed" | "template";
  label: string;
  total: number;
  success: number;
  failed: number;
  unknown: number;
  duration: Distribution;
};

export const durationDistribution = Prisma.sql`
  jsonb_build_object(
    'count', COUNT(elapsed_ms),
    'meanMs', AVG(elapsed_ms),
    'medianMs', PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY elapsed_ms),
    'p95Ms', PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY elapsed_ms)
  )
`;
