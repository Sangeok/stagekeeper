import { WORKING_TIMEOUT_MS } from "@harness/app-core/execution/runner-status.mjs";

export function ranRecently(activeAt: Date | string | null, now: number): boolean {
  return activeAt !== null && now - new Date(activeAt).getTime() <= WORKING_TIMEOUT_MS;
}
