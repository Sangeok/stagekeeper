import type { PrismaClient } from "@/generated/prisma/client";
import {
  OrganizationReadFailure, productionOrganizationConfig, readOrganizationEvidence, type OrganizationEvidence,
} from "./organization-source";
import { matchesOrganizationAttempt, preflightOrganizationStore, storeOrganizationEvidence } from "./organization-store";

const MIN_REMAINING_MS = 70_000;
const STORE_RESERVE_MS = 10_000;
type Status = Awaited<ReturnType<typeof storeOrganizationEvidence>>["status"] | OrganizationReadFailure["reason"];

export async function runOrganizationSync(db: PrismaClient, remainingMs: number) {
  const started = performance.now();
  const remaining = () => Math.floor(remainingMs - (performance.now() - started));
  let requests = 0;
  let rows: OrganizationEvidence["rows"] | undefined;
  function report(status: Status, changed = 0, excluded = 0) {
    return { status, requests, rows, changed, excluded, elapsedMs: Math.ceil(performance.now() - started) };
  }

  try {
    if (!productionOrganizationConfig()) return report("closed");
    if (!Number.isFinite(remainingMs) || remainingMs < MIN_REMAINING_MS) return report("budget");
    const attempt = await preflightOrganizationStore(db);
    if (!attempt || !matchesOrganizationAttempt(attempt)) return report("closed");

    const evidence = await readOrganizationEvidence(remaining());
    requests = evidence.requests;
    rows = evidence.rows;
    const available = remaining();
    if (available < STORE_RESERVE_MS) return report("budget");

    const stored = await storeOrganizationEvidence(db, attempt, evidence, available);
    return report(stored.status, stored.changed, stored.excluded);
  } catch (error) {
    if (error instanceof OrganizationReadFailure) {
      requests = error.requests;
      rows = error.rows;
      return report(error.reason);
    }
    return report("unavailable");
  }
}
