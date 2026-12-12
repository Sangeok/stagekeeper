export const DELETED_WITH_ACCOUNT = [
  "Projects, with their backlog, board, history and pipeline settings",
  "Connected devices",
  "The GitHub repository connection",
  "Your plan",
] as const;

export function inProgressNote(count: number): string {
  return count === 1
    ? "1 item is in progress. Deleting the account stops it."
    : `${count} items are in progress. Deleting the account stops them.`;
}

export function subscriptionEndNote(planName: string): string {
  return `Your ${planName} subscription ends now. The rest of the paid period is not refunded.`;
}

export function refundFirstNote(email: string): string {
  return `If a charge is less than 14 days old and you want it refunded, write to ${email} before you delete the account.`;
}
