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
