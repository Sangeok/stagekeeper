import assert from "node:assert/strict";
import { it } from "node:test";
import type { ReconcileScope } from "./reconciliation-scope";
import { createReconciliationStore, type SourceRow } from "./reconciliation-store";

const scope: ReconcileScope = {
  organizationId: "org", environment: "sandbox", source: "refund", from: 0, until: 100,
};

function refund(id: number, amountCents = BigInt(100)) {
  return {
    id: String(id), status: "succeeded", occurredAt: id, amountCents,
    taxCents: BigInt(10), currency: "usd", orderId: "order",
  };
}

function page(rows: SourceRow[], cursor = 1, next: number | null = null, asOf = 100) {
  return { scope, asOf, rows, cursor, next };
}

it("commits 100 rows with the next position and rejects oversized or inconsistent pages without partial writes", () => {
  const store = createReconciliationStore(scope, 10, () => 100);
  const lease = store.acquire(scope, 100)!;
  const rows = Array.from({ length: 100 }, (_, id) => refund(id));
  const extra = { ...refund(99), id: "extra" };
  const before = store.read(scope);
  assert.equal(store.savePage(lease, page([...rows, extra])), false);
  assert.deepEqual(store.read(scope), before);
  assert.equal(store.savePage(lease, page(rows, 1, 2)), true);
  const saved = store.read(scope);
  assert.equal(saved?.candidateCount, 100);
  assert.equal(saved?.cursor, 2);
  assert.equal(saved?.publication, null);
  assert.equal(store.publish(lease, { scope, asOf: 100, expectedRows: [] }), false);
  for (const invalid of [
    page([refund(1)], 1, 2),
    page([refund(100)], 2),
    page([extra, refund(1)], 2),
    page([], 2, 3),
    page([], 2, null, 99),
    { ...page([], 2), scope: { ...scope, organizationId: "other" } },
    { ...page([], 2), scope: { ...scope, environment: "production" } } as const,
  ]) {
    assert.equal(store.savePage(lease, invalid), false);
    assert.deepEqual(store.read(scope), saved);
  }
});

it("rejects a future snapshot before staging rows and permits immediate cancellation", () => {
  const store = createReconciliationStore(scope, 10, () => 100);
  const lease = store.acquire(scope, 100)!;
  const before = store.read(scope);
  assert.equal(store.savePage(lease, page([refund(1)], 1, null, 101)), false);
  assert.deepEqual(store.read(scope), before);
  assert.equal(store.cancel(lease), true);
  assert.equal(store.publish(lease, { scope, asOf: 100, expectedRows: [] }), false);
});

it("discards staged rows and position on an exception and accepts the same page on retry", () => {
  let fail = false;
  const store = createReconciliationStore(scope, 10, () => {
    if (fail) throw new Error("interrupted");
    return 100;
  });
  const lease = store.acquire(scope, 100)!;
  assert.equal(store.savePage(lease, page([refund(1)], 1, 2)), true);
  const before = store.read(scope);
  const next = page([refund(2), refund(3)], 2);
  fail = true;
  assert.throws(() => store.savePage(lease, next), /interrupted/);
  assert.deepEqual(store.read(scope), before);
  fail = false;
  assert.equal(store.savePage(lease, next), true);
  assert.equal(store.read(scope)?.candidateCount, 3);
  assert.equal(store.read(scope)?.cursor, null);
  const complete = store.read(scope);
  const expected = { scope, asOf: 100, expectedRows: [refund(1), refund(2), refund(3)] };
  fail = true;
  assert.throws(() => store.publish(lease, expected), /interrupted/);
  assert.deepEqual(store.read(scope), complete);
  fail = false;
  assert.equal(store.publish(lease, expected), true);
});

it("requires independent evidence for the entire range even when two mixed scans agree", () => {
  let now = 100;
  const store = createReconciliationStore(scope, 10, () => now);
  const first = store.acquire(scope, now)!;
  assert.equal(store.savePage(first, page([refund(1), refund(2)])), true);
  assert.equal(store.publish(first, { scope, asOf: 100, expectedRows: [refund(2), refund(1)] }), true);
  const previous = store.read(scope)?.publication;
  assert.equal(previous?.verifiedAt, 100);

  for (const asOf of [101, 102]) {
    now = asOf;
    const lease = store.acquire(scope, now)!;
    assert.equal(store.savePage(lease, page([refund(1), refund(2)], 1, 2, asOf)), true);
    assert.equal(store.savePage(lease, page([refund(5), refund(4)], 2, null, asOf)), true);
    assert.equal(store.publish(lease, null), false);
    assert.equal(store.publish(lease, { scope, asOf, expectedRows: [refund(3), refund(1), refund(5), refund(4)] }), false);
    assert.deepEqual(store.read(scope)?.publication, previous);
    assert.equal(store.cancel(lease), true);
  }
});

it("checks the independent snapshot's scope, time, status, cents, tax, and references before publishing once", () => {
  const store = createReconciliationStore(scope, 10, () => 100);
  const lease = store.acquire(scope, 100)!;
  const row = refund(1);
  assert.equal(store.savePage(lease, page([row])), true);
  const expected = { scope, asOf: 100, expectedRows: [refund(1)] };
  const before = store.read(scope);
  for (const mismatch of [
    { ...expected, scope: { ...scope, from: -1 } },
    { ...expected, asOf: 99 },
    { ...expected, expectedRows: [refund(1), refund(1)] },
    { ...expected, expectedRows: [{ ...refund(1), status: "failed" }] },
    { ...expected, expectedRows: [refund(1, BigInt(99))] },
    { ...expected, expectedRows: [{ ...refund(1), taxCents: BigInt(1) }] },
    { ...expected, expectedRows: [{ ...refund(1), orderId: "other" }] },
  ]) {
    assert.equal(store.publish(lease, mismatch), false);
    assert.deepEqual(store.read(scope), before);
  }
  row.status = "failed";
  assert.equal(store.publish(lease, expected), true);
  const saved = store.read(scope);
  assert.deepEqual(saved?.publication, { verifiedAt: 100, asOf: 100, rows: [refund(1)] });
  assert.equal(store.publish(lease, expected), false);
  assert.deepEqual(store.read(scope), saved);
});

it("rechecks a changed refund from before the interrupted cursor and keeps the last verified result until recovery", () => {
  let now = 100;
  const store = createReconciliationStore(scope, 10, () => now);
  const initial = store.acquire(scope, now)!;
  assert.equal(store.savePage(initial, page([refund(1), refund(2)])), true);
  assert.equal(store.publish(initial, { scope, asOf: 100, expectedRows: [refund(1), refund(2)] }), true);
  now = 101;
  const interrupted = store.acquire(scope, now)!;
  assert.equal(store.savePage(interrupted, page([refund(1)], 1, 2, 99)), false);
  assert.equal(store.savePage(interrupted, page([refund(1)], 1, 2, 101)), true);
  assert.equal(store.read(scope)?.cursor, 2);
  now = 111;
  const recovered = store.acquireNext([scope], now)!;
  assert.equal(recovered.generation, 3);
  assert.equal(store.read(scope)?.candidateCount, 0);
  assert.equal(store.read(scope)?.cursor, 1);
  assert.equal(store.savePage(recovered, page([refund(2)], 2, null, 111)), false);
  assert.equal(store.savePage(interrupted, page([refund(2)], 2, null, 101)), false);
  assert.equal(store.savePage(recovered, page([refund(1, BigInt(150))], 1, 2, 111)), true);
  assert.equal(store.savePage(recovered, page([refund(2)], 2, null, 111)), true);
  assert.equal(store.read(scope)?.publication?.verifiedAt, 100);
  assert.equal(store.publish(recovered, { scope, asOf: 111, expectedRows: [refund(1, BigInt(150)), refund(2)] }), true);
  assert.deepEqual(store.read(scope)?.publication?.rows.map(row => row.amountCents), [BigInt(150), BigInt(100)]);
  assert.equal(store.read(scope)?.publication?.verifiedAt, 111);
});

it("rejects publication when the lease expires, is cancelled, or changes generation at the final check", () => {
  for (const stop of ["expiry", "cancel", "takeover"] as const) {
    let now = 100;
    let beforeCommit: (() => void) | undefined;
    const store = createReconciliationStore(scope, 10, () => {
      const action = beforeCommit;
      beforeCommit = undefined;
      action?.();
      return now;
    });
    const first = store.acquire(scope, now)!;
    assert.equal(store.savePage(first, page([refund(1)])), true);
    beforeCommit = () => {
      if (stop === "cancel") {
        assert.equal(store.cancel(first), true);
      } else {
        now = 110;
        if (stop === "takeover") assert.equal(store.acquire(scope, now)?.generation, 2);
      }
    };
    assert.equal(store.publish(first, { scope, asOf: 100, expectedRows: [refund(1)] }), false);
    assert.equal(store.read(scope)?.publication, null);
    assert.equal(store.read(scope)?.generation, stop === "takeover" ? 2 : 1);
  }
});
