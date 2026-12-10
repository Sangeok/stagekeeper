import { countNoun } from "@/fsd/shared/lib/count-noun";
import type { Plan } from "@harness/shared/plans/limits.mjs";
import { FREE_SLOT_NOTE, planLabel } from "@/fsd/entities/account-plan";


export { connectionSummary } from "@/fsd/entities/account-plan";

export function activityLines(openItems: number, openRuns: number): string[] {
  const lines = [];
  if (openItems > 0) lines.push(countNoun(openItems, "open item"));
  if (openRuns > 0) lines.push(countNoun(openRuns, "open agent run"));
  return lines.length > 0 ? lines : ["Nothing open"];
}

const BASIS: Record<string, string> = {
  "user-selection": "your earlier selection",
  "recent-agent-activity": "the most recent agent activity",
  "recent-project-sync": "the most recent sync",
  "recent-registration": "the most recent connection",
};

export function selectionNotice({ plan, limit, notSelectedCount, over, kept }: {
  plan: Plan; limit: number | null; notSelectedCount: number; over: boolean; kept: { names: string[]; basis: string | null } | null;
}): string[] {
  const lines: string[] = [];
  if (kept) {
    const basis = kept.basis === null ? undefined : BASIS[kept.basis];
    lines.push(`After your plan changed, ${kept.names.join(", ")} stayed in use${basis ? `, chosen by ${basis}` : ""}.`);
  }
  const one = notSelectedCount === 1;
  const readOnly = `${notSelectedCount} of your connected repositories ${one ? "is" : "are"} not selected, so ${one ? "it is" : "they are"} read only.`;
  lines.push(limit === null ? readOnly : `${readOnly} The ${planLabel(plan)} plan allows ${limit} in use.`);
  const choose = "Choose Use this project to change which repositories are in use.";
  lines.push(over ? `${choose} ${FREE_SLOT_NOTE}` : choose);
  return lines;
}

export const NOT_SELECTED_BOUNDARY = "Not selected, so read only.";
