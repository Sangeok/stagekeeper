import assert from "node:assert/strict";
import { it } from "node:test";
import { createReconciliationBudget, plannedCalls, type Reply } from "./reconciliation-budget";

function fixture(remaining = 70_000) {
  let now = 0;
  const waits: number[] = [];
  const budget = createReconciliationBudget(() => now, ms => {
    waits.push(ms);
    now += ms;
  }, remaining);
  return { budget, waits, advance: (ms: number) => { now += ms; } };
}

it("counts one page per empty source and reports independent scans separately", () => {
  assert.deepEqual(plannedCalls([0, 0, 0, 0, 0]), { base: 9, independent: 5, total: 14 });
  assert.deepEqual(plannedCalls([10, 40, 45, 2, 0]), { base: 9, independent: 5, total: 14 });
  assert.deepEqual(plannedCalls([500, 2500, 2600, 120, 8]), { base: 63, independent: 59, total: 122 });
  assert.deepEqual(plannedCalls([1000, 5000, 5200, 250, 10]), { base: 120, independent: 116, total: 236 });
});

it("admits exactly 70 seconds and protects ten seconds for saving", () => {
  const short = fixture(69_999);
  assert.equal(short.budget.request("product", () => ({ status: 200, data: 1 })), null);
  assert.equal(short.budget.report().stop, "skipped");
  assert.equal(short.budget.report().count, 0);
  const { budget, advance } = fixture();
  assert.equal(budget.request("product", remainingMs => {
    assert.equal(remainingMs, 60_000);
    advance(1000);
    return { status: 200, data: 1 };
  }), 1);
  advance(59_000);
  assert.equal(budget.canPublish(), true);
  advance(1);
  assert.equal(budget.canPublish(), false);
  assert.equal(budget.report().stop, "budget");
});

it("permits the 80th request and refuses the 81st before sending it", () => {
  const { budget } = fixture();
  let sent = 0;
  const read = () => ({ status: 200 as const, data: ++sent });
  assert.equal(budget.request("product", read), 1);
  for (let index = 0; index < 77; index++) assert.equal(budget.request("page", read), index + 2);
  assert.equal(budget.request("detail", read), 79);
  assert.equal(budget.request("independent", read), 80);
  assert.equal(budget.canPublish(), true);
  assert.equal(budget.request("detail", read), null);
  assert.equal(sent, 80);
  assert.deepEqual(budget.report().calls, { product: 1, page: 77, detail: 1, independent: 1 });
  assert.equal(budget.canPublish(), false);
});

it("rejects an answer arriving at exactly 60 seconds even with extra wall-clock time", () => {
  for (const elapsed of [59_999, 60_000]) {
    const { budget, advance } = fixture(120_000);
    const result = budget.request("page", () => {
      advance(elapsed);
      return { status: 200, data: 1 };
    });
    assert.equal(result, elapsed < 60_000 ? 1 : null);
    assert.equal(budget.canPublish(), elapsed < 60_000);
    assert.equal(budget.report().waitMs, elapsed);
  }
});

it("retries only rate limits, server errors and timeouts, at most twice per request", () => {
  for (const status of [429, 500, 599, "timeout"] as const) {
    const { budget, advance, waits } = fixture();
    const result = budget.request("page", (): Reply<number> => {
      advance(10);
      return { status, retryAfterMs: 100 };
    });
    assert.equal(result, null);
    assert.deepEqual(waits, [100, 100]);
    assert.equal(budget.report().retries, 2);
    assert.equal(budget.report().count, 3);
    assert.equal(budget.report().waitMs, 230);
    assert.equal(budget.report().stop, "failed");
  }
  for (const status of [400, 401, 403, 404, 600]) {
    const { budget, waits } = fixture();
    assert.equal(budget.request("detail", () => ({ status, retryAfterMs: 100 })), null);
    assert.equal(budget.report().count, 1);
    assert.equal(budget.report().stop, status === 401 || status === 403 ? "auth" : "failed");
    assert.deepEqual(waits, []);
  }
});

it("counts successful retries and declines a requested delay that consumes the remaining time", () => {
  const { budget, advance, waits } = fixture();
  const replies: Reply<number>[] = [{ status: 429, retryAfterMs: 300 }, { status: "timeout" }, { status: 200, data: 7 }];
  assert.equal(budget.request("product", () => {
    advance(100);
    return replies.shift()!;
  }), 7);
  assert.equal(budget.report().waitMs, 600);
  assert.equal(budget.report().retryWaitMs, 300);
  assert.equal(budget.report().retries, 2);
  assert.equal(budget.request("page", () => ({ status: 429, retryAfterMs: 59_400 })), null);
  assert.deepEqual(waits, [300]);
  assert.equal(budget.report().count, 4);
  assert.equal(budget.report().stop, "budget");
});
