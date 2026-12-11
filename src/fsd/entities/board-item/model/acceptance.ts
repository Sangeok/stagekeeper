export function isAwaitingAcceptance(status: string | null, accepted: boolean): boolean {
  return status === "done" && !accepted;
}

export type AcceptanceFacts = { status: string; accepted: boolean; node: string | null; hasActiveFailure: boolean };

export function isAcceptanceFailed({ status, accepted, node, hasActiveFailure }: AcceptanceFacts): boolean {
  return isAwaitingAcceptance(status, accepted) && node === "accept" && hasActiveFailure;
}
