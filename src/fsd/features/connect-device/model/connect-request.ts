export type ConnectRequest = { name: string; os: string; requestedAt: string };
export type ConnectDecision = "allow" | "deny";
export type ConnectFailure = { ok: false; reason: "no-match" | "expired" | "rate-limited"; message: string };
export type ConnectLookup = { ok: true; request: ConnectRequest } | ConnectFailure;
export type ConnectAnswer = { ok: true; decision: ConnectDecision } | ConnectFailure;
export type ConnectReview = { step: "review"; code: string; request: ConnectRequest; error: string | null };
export type ConnectStep = { step: "code"; error: string | null } | ConnectReview | { step: "done"; decision: ConnectDecision };

export const CONNECT_START: ConnectStep = { step: "code", error: null };
export const CODE_LENGTH = 8;
export const NO_MATCH_MESSAGE = "That code doesn't match a waiting request. Check the code in your terminal.";
export const EXPIRED_MESSAGE = "That request expired. Run init again to get a new code.";
export const UNKNOWN_RESULT_MESSAGE = "Couldn't confirm the result. Check your terminal before trying again.";

export function codeCharacters(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);
}

export function connectFailure(failure: { reason: string; code?: string }): ConnectFailure {
  if (failure.code === "RATE_LIMITED") return { ok: false, reason: "rate-limited", message: failure.reason };
  if (failure.reason === "expired") return { ok: false, reason: "expired", message: EXPIRED_MESSAGE };
  return { ok: false, reason: "no-match", message: NO_MATCH_MESSAGE };
}

export function afterLookup(code: string, result: ConnectLookup): ConnectStep {
  return result.ok ? { step: "review", code, request: result.request, error: null } : { step: "code", error: result.message };
}

export function afterAnswer(review: ConnectReview, result: ConnectAnswer): ConnectStep {
  if (result.ok) return { step: "done", decision: result.decision };
  if (result.reason === "rate-limited") return { ...review, error: result.message };
  return { step: "code", error: result.message };
}
