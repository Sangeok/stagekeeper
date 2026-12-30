import assert from "node:assert/strict";
import { it } from "node:test";
import type { ReconcileScope } from "./reconciliation-scope";
import { createReconciliationStore } from "./reconciliation-store";

const scope: ReconcileScope = {
  organizationId: "org", environment: "sandbox", source: "refund", from: 0, until: 10,
};

it("isolates leases by source and interval within the allowed organization and environment", () => {
  const store = createReconciliationStore(scope, 10, () => 100);
  const lease = store.acquire(scope, 100);
  assert.equal(lease?.generation, 1);
  assert.equal(store.acquire({ ...scope }, 101), null);
  assert.equal(store.acquire({ ...scope, source: "payment" }, 101)?.generation, 1);
  assert.equal(store.acquire({ ...scope, from: 10, until: 20 }, 101)?.generation, 1);
  for (const other of [
    { ...scope, organizationId: "other" },
    { ...scope, environment: "production" } as const,
    { ...scope, until: 0 },
  ]) {
    assert.equal(store.acquire(other, 101), null);
    assert.equal(store.read(other), null);
  }
  assert.equal(store.read(scope)?.generation, 1);
});

it("allows takeover exactly at expiry and rejects cancellation or writes from the displaced worker", () => {
  let now = 100;
  const store = createReconciliationStore(scope, 10, () => now);
  const first = store.acquire(scope, now)!;
  const page = { scope, asOf: 100, rows: [], cursor: 1, next: null };
  const expected = { scope, asOf: 100, expectedRows: [] };
  assert.equal(store.savePage(first, page), true);
  now = 109;
  assert.equal(store.acquire(scope, now), null);
  now = 110;
  assert.equal(store.publish(first, expected), false);
  assert.equal(store.read(scope)?.publication, null);
  const second = store.acquire(scope, now)!;
  assert.equal(second.generation, 2);
  assert.equal(store.read(scope)?.cursor, 1);
  const before = store.read(scope);
  assert.equal(store.cancel(first), false);
  assert.equal(store.savePage(first, page), false);
  assert.equal(store.publish(first, expected), false);
  assert.deepEqual(store.read(scope), before);
  assert.equal(store.savePage(second, page), true);
  assert.equal(store.publish(second, expected), true);
  assert.equal(store.read(scope)?.publication?.verifiedAt, 110);
});

it("alternates recent and longest waiting unfinished ranges and preserves independently completed ranges", () => {
  let now = 100;
  const store = createReconciliationStore(scope, 10, () => now);
  const complete = scope;
  const oldest = { ...scope, from: 10, until: 20 };
  const waiting = { ...scope, from: 20, until: 30 };
  const recent = { ...scope, from: 30, until: 40 };
  const ranges = [waiting, complete, recent, oldest];
  const first = store.acquire(complete, now)!;
  assert.equal(store.savePage(first, { scope: complete, asOf: 100, rows: [], cursor: 1, next: null }), true);
  assert.equal(store.publish(first, { scope: complete, asOf: 100, expectedRows: [] }), true);
  const saved = store.read(complete);

  for (const expected of [recent, oldest, recent, waiting, recent, oldest]) {
    const lease = store.acquireNext(ranges, ++now)!;
    assert.deepEqual(lease.scope, expected);
    assert.equal(store.cancel(lease), true);
  }
  assert.deepEqual(store.read(complete), saved);
  assert.equal(store.acquireNext([complete], now), null);
});
