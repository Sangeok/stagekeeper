import { z } from "zod";
import type { Breakdown } from "./metrics-distribution";

export const exactModels = {
  "gpt-4o": "g4o",
  "gpt-6.2-sol": "g62s",
  "gpt-6.3-astra": "g63a",
  "gpt-6.4-terra": "g64t",
  "gpt-6.4-luna": "g64l",
  "claude-opus-4-6": "o46",
  "claude-sonnet-4-5": "s45",
  "claude-3-7-sonnet-20250219": "s37",
} as const;

export type BoardEvidence = {
  activeBoards: number;
  doneBoards: number;
  failedAcceptanceBoards: number;
  unresolvedAcceptanceBoards: number;
};

export type RunEvidence = {
  discarded: number;
  itemGate: number;
  itemProgress: number;
  itemUnknown: number;
};

const count = z.int().nonnegative();
const elapsed = z.number().nonnegative();
const duration = z.strictObject({ count, meanMs: elapsed.nullable(), medianMs: elapsed.nullable(), p95Ms: elapsed.nullable() })
  .refine(({ count, meanMs, medianMs, p95Ms }) => count === 0
    ? meanMs === null && medianMs === null && p95Ms === null
    : meanMs !== null && medianMs !== null && p95Ms !== null && p95Ms >= medianMs);
const modelBreakdown = z.strictObject({
  dimension: z.enum(["requested", "observed"]),
  label: z.enum([...Object.values(exactModels), "unknown", "other"]),
  total: z.int().positive(), success: count, failed: count, unknown: count, duration,
}).refine(row => row.success + row.failed + row.unknown === row.total && row.duration.count <= row.total);
const evidenceSchema = z.strictObject({
  activeBoards: count, doneBoards: count, failedAcceptanceBoards: count, unresolvedAcceptanceBoards: count,
  discarded: count, itemGate: count, itemProgress: count, itemUnknown: count, models: modelBreakdown.array().max(20),
});

export type ModelEvidence = z.infer<typeof modelBreakdown>;

function dimensionTotals(rows: Breakdown[], dimension: "requested" | "observed") {
  return rows.filter(row => row.dimension === dimension).reduce(
    (sum, row) => [
      sum[0] + row.total, sum[1] + row.success, sum[2] + row.failed, sum[3] + row.unknown, sum[4] + row.duration.count,
    ],
    [0, 0, 0, 0, 0],
  );
}

export function checkedPipelineEvidence(
  input: unknown,
  context: {
    current: { work: number; item: number; gate: number; held: number };
    ended: { total: number; completed: number };
    interventions: { web: number; session: number; planRevisions: number };
    breakdown: Breakdown[];
  },
) {
  const evidence = evidenceSchema.parse(input);
  const { current, ended, interventions, breakdown } = context;
  const { activeBoards, doneBoards, discarded, itemGate, itemProgress, itemUnknown, models } = evidence;
  const workGate = current.gate - itemGate;
  if (doneBoards > activeBoards || activeBoards === 0 && Object.values(interventions).some(value => value !== 0)
    || discarded > ended.total - ended.completed || current.held + itemGate + itemProgress + itemUnknown !== current.item
    || workGate < 0 || workGate > current.work) throw new Error("Inconsistent pipeline evidence");

  if (new Set(models.map(row => row.dimension + ":" + row.label)).size !== models.length)
    throw new Error("Duplicate pipeline model evidence");
  for (const dimension of ["requested", "observed"] as const) {
    const expected = dimensionTotals(breakdown, dimension);
    const actual = dimensionTotals(models, dimension);
    if (expected.some((value, index) => value !== actual[index])) throw new Error("Inconsistent pipeline model evidence");
  }
  return evidence;
}
