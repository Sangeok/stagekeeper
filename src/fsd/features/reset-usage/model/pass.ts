import type { Plan } from "@harness/shared/plans/limits.mjs";
import type { ActionResult } from "@/fsd/shared/api/result";

export type PassGroup = { passId: string; expiresAt: string | null; count: number };
export type ResetRequest = { passId: string; plan: Plan; percent: number; resetAt: string; resetVersion: number };
export type ResetAction = (selection: ResetRequest) => Promise<ActionResult>;

export function expiryStamp(expiresAt: string): string {
  const stamp = expiresAt.replace("T", " ").replace(/\.000Z$/, "").replace(/Z$/, "");
  return `${stamp.length === 19 && stamp.endsWith(":00") ? stamp.slice(0, 16) : stamp} UTC`;
}

export function expiryText(expiresAt: string | null): string {
  return expiresAt ? `Expires ${expiryStamp(expiresAt)}` : "No expiry";
}

export function timeLeft(end: string, now: number): string {
  const ms = Date.parse(end) - now;
  if (ms <= 0) return "0 min";
  if (ms < 60_000) return "less than a minute";
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}
