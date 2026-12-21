import type { LocalOperationsTarget } from "./environment";
import { minuteMs } from "./storage";

type CheckAttempts = Map<string, { minute: number; running: boolean }>;
const globalForOperations = globalThis as typeof globalThis & { stagekeeperOperationChecks?: CheckAttempts };
const attempts = globalForOperations.stagekeeperOperationChecks ??= new Map();

export function createAutomaticOperationsCheck(
  check: (target: LocalOperationsTarget) => Promise<unknown>,
  clock = Date.now,
) {
  return async function runAutomaticOperationsCheck(database: string, target: LocalOperationsTarget): Promise<void> {
    const minute = Math.floor(clock() / minuteMs);
    const previous = attempts.get(database);
    if (previous && (previous.running || minute <= previous.minute)) return;

    const attempt = { minute, running: true };
    attempts.set(database, attempt);
    try {
      await check(target);
    } finally {
      attempt.running = false;
    }
  };
}
