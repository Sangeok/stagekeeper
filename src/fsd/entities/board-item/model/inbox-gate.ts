import { isGateId } from "@harness/app-core/pipeline/pipeline.mjs";
import { STATUSES, findRule } from "@harness/app-core/pipeline/transitions.mjs";

export type GateRow = { status: string; gate: string | null };

export function openGateOf(status: string, cursor: string | null): string | null {
  return status !== "on_hold" && isGateId(cursor) ? cursor : null;
}

export function isAtGate(row: GateRow): boolean {
  return row.gate !== null;
}

export function needsHumanDecision(row: GateRow): boolean {
  return isAtGate(row) || resumeTargetsFor(row.status).length > 0;
}

export function pendingInboxCount(rows: readonly GateRow[]): number {
  return rows.filter(needsHumanDecision).length;
}

export function resumeTargetsFor(status: string): string[] {
  return STATUSES.filter((to: string) => findRule("human", status, to)?.kind === "resume");
}
