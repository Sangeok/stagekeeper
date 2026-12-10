import type { Plan } from "@harness/shared/plans/limits.mjs";
import { countNoun } from "@/fsd/shared/lib/count-noun";
import { planLabel } from "./plan-label";

const repositories = (n: number): string => countNoun(n, "repository", "repositories");

export type ConnectionSummary = { line: string; full: boolean; over: boolean };

export function connectionSummary({ plan, limit, connectedCount }: { plan: Plan; limit: number | null; connectedCount: number }): ConnectionSummary {
  const name = planLabel(plan);
  if (limit === null) return { line: `${repositories(connectedCount)} connected on the ${name} plan.`, full: false, over: false };
  if (connectedCount > limit) return { line: `${repositories(connectedCount)} connected. The ${name} plan allows ${limit}.`, full: true, over: true };
  return { line: `${connectedCount} of ${repositories(limit)} connected on the ${name} plan.`, full: connectedCount >= limit, over: false };
}

export const FREE_SLOT_NOTE = "A new repository needs a free slot, so disconnect the ones you no longer need.";
