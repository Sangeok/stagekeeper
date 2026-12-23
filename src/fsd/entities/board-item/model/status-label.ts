export const STATUS_LABEL: Record<string, string> = {
  proposed: "Proposed",
  planning: "Planning",
  in_review: "In review",
  implementing: "Implementing",
  done: "Implemented",
  on_hold: "On hold",
};

export const ACCEPTED_LABEL = "Accepted";

export function statusLabel(status: string | null): string {
  if (status === null) return "Not on board";
  return Object.prototype.hasOwnProperty.call(STATUS_LABEL, status) ? STATUS_LABEL[status] : status;
}

export function itemStateLabel(status: string | null, accepted: boolean): string {
  return status === "done" && accepted ? ACCEPTED_LABEL : statusLabel(status);
}
