const maxCalls = 80;
const waitLimit = 60_000;
const reserve = 10_000;
const attempts = 3;
type Kind = "product" | "page" | "detail" | "independent";
type Stop = "skipped" | "budget" | "auth" | "failed";
export type Reply<T> = { status: 200; data: T } | { status: number | "timeout"; retryAfterMs?: number };

export function createReconciliationBudget(clock: () => number, wait: (ms: number) => void, deadline: number) {
  const startedAt = clock();
  const calls = { product: 0, page: 0, detail: 0, independent: 0 };
  let count = 0;
  let retries = 0;
  let waitMs = 0;
  let retryWaitMs = 0;
  let stop: Stop | null = deadline - startedAt >= waitLimit + reserve ? null : "skipped";

  function remaining() {
    return Math.min(waitLimit - waitMs, deadline - clock() - reserve);
  }

  function canPublish() {
    if (!stop && (waitMs >= waitLimit || deadline - clock() < reserve)) stop = "budget";
    return !stop;
  }

  function canRequest() {
    if (!stop && (count >= maxCalls || remaining() <= 0)) stop = "budget";
    return !stop;
  }

  function request<T>(kind: Kind, read: (remainingMs: number) => Reply<T>): T | null {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (!canRequest()) return null;
      const remainingMs = remaining();
      count++;
      calls[kind]++;
      if (attempt) retries++;
      const start = clock();
      let reply: Reply<T>;
      try {
        reply = read(remainingMs);
      } catch {
        stop = "failed";
        return null;
      } finally {
        const elapsed = clock() - start;
        if (!Number.isSafeInteger(elapsed) || elapsed < 0) stop = "failed";
        else waitMs += elapsed;
      }
      if (reply.status === 401 || reply.status === 403) {
        stop = "auth";
        return null;
      }
      if (!canPublish()) return null;
      if (reply.status === 200 && "data" in reply) return reply.data;
      const retryable = reply.status === "timeout" || reply.status === 429 || (reply.status >= 500 && reply.status <= 599);
      if (!retryable || attempt + 1 === attempts) {
        stop = "failed";
        return null;
      }
      const delay = "retryAfterMs" in reply ? reply.retryAfterMs ?? 0 : 0;
      if (!Number.isSafeInteger(delay) || delay < 0 || delay >= remaining() || count >= maxCalls) {
        stop = "budget";
        return null;
      }
      if (delay) {
        const start = clock();
        try {
          wait(delay);
        } catch {
          stop = "failed";
          return null;
        }
        const elapsed = clock() - start;
        if (!Number.isSafeInteger(elapsed) || elapsed < delay) {
          stop = "failed";
          return null;
        }
        retryWaitMs += elapsed;
        waitMs += elapsed;
      }
    }
    return null;
  }

  function report() {
    return { startedAt, calls: { ...calls }, count, retries, waitMs, retryWaitMs, stop };
  }

  return { request, canRequest, canPublish, report };
}

export function plannedCalls(rows: readonly number[]) {
  const pages = rows.reduce((sum, count) => sum + Math.max(1, Math.ceil(count / 100)), 0);
  return { base: 4 + pages, independent: pages, total: 4 + 2 * pages };
}
