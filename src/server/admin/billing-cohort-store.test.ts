import assert from "node:assert/strict";
import { it } from "node:test";
import { createBillingCohortStore } from "./billing-cohort-store";

const week = 168 * 3_600_000;
const scope = { organizationId: "org", environment: "sandbox" as const, from: 0, until: 2 * week };
const point = { revision: 2, asOf: week + 1, verifiedAt: week };
const member = { id: "one", joinedAt: 0, firstPaidAt: week - 1 };
const snapshot = { ...scope, ...point, batchId: "initial", members: [member] };
const change = { ...scope, ...point, batchId: "next", expectedVersion: 4, revision: 3, changes: [member] };
const state = { ...point, version: 4, eligible: 5, converted: 2, observing: 3, rebuildAt: null };
const stored = {
  scope_id: "7", revision: "2", version: "4", as_of: String(week + 1), verified_at: String(week),
  eligible: "5", converted: "2", observing: "3", rebuild_at: null, batch_id: "prior", operation: "update",
};
const watermark = [{ minimum_revision: "0" }];

function database(...responses: Record<string, unknown>[][]) {
  const writes: unknown[][] = [];
  const store = createBillingCohortStore(async work => work(async (sql, params) => {
    if (!sql.trimStart().startsWith("SELECT")) writes.push(params);
    const rows = responses.shift();
    if (!rows) throw new Error("unexpected database access");
    return { rows };
  }));
  return { store, writes };
}

it("rejects unverified snapshots and future verification before opening a transaction", async () => {
  const store = createBillingCohortStore(async () => { throw new Error("unexpected transaction"); });
  for (const members of [
    [member, member],
    [{ ...member, firstPaidAt: -1 }],
    [{ ...member, joinedAt: Number.MAX_SAFE_INTEGER }],
    [{ ...member, id: " " }],
  ]) {
    await assert.rejects(store.initialize({ ...snapshot, members }), /invalid cohort snapshot/);
  }
  const verifiedAt = point.asOf + 1;
  await assert.rejects(store.initialize({ ...snapshot, verifiedAt }), /invalid cohort batch/);
  await assert.rejects(store.update({ ...change, verifiedAt }), /invalid cohort batch/);
  await assert.rejects(store.rebuild({ ...snapshot, verifiedAt, expectedVersion: 4 }), /invalid cohort batch/);
});

it("distinguishes absent scopes from zero counts and rejects unsafe bigint results", async () => {
  const { store, writes } = database([], [{ ...stored, eligible: "0", converted: "0", observing: "0" }],
    [{ ...stored, observing: "9007199254740992" }]);

  assert.equal(await store.read(scope), null);
  assert.deepEqual(await store.read(scope), { ...state, eligible: 0, converted: 0, observing: 0 });
  await assert.rejects(store.read(scope), /invalid cohort integer/);
  assert.deepEqual(writes, []);
});

it("recognizes the last committed request and rejects stale or conflicting workers without writes", async () => {
  const { store, writes } = database(watermark, [stored], watermark, [stored], watermark, [stored], watermark, [stored]);
  const retry = { ...change, ...point, expectedVersion: 3, batchId: "prior" };

  assert.deepEqual(await store.update(retry), { state: "duplicate", current: state });
  assert.deepEqual(await store.update({ ...retry, asOf: point.asOf + 1 }), { state: "conflict", current: state });
  assert.deepEqual(await store.update({ ...change, expectedVersion: 3 }), { state: "conflict", current: state });
  assert.deepEqual(await store.update({ ...change, ...point, changes: [] }), { state: "duplicate", current: state });
  assert.deepEqual(writes, []);
});

it("rejects either clock moving backward and refuses a snapshot behind a held revision", async () => {
  const { store, writes } = database(watermark, [stored], watermark, [stored], watermark, [{ ...stored, rebuild_at: "5" }]);

  await assert.rejects(store.update({ ...change, asOf: week }), /cohort time reversed/);
  await assert.rejects(store.update({ ...change, verifiedAt: week - 1 }), /cohort time reversed/);
  await assert.rejects(store.rebuild({ ...snapshot, revision: 4, expectedVersion: 4 }), /stale cohort snapshot/);
  assert.deepEqual(writes, []);
});

it("holds invalid revisions and duplicate member changes without publishing their data or timestamps", async () => {
  for (const [input, rebuildAt] of [
    [{ ...change, revision: 5 }, 5],
    [{ ...change, revision: 1 }, 2],
    [{ ...change, revision: 2 }, 2],
    [{ ...change, changes: [member, member] }, 3],
    [{ ...change, changes: [{ ...member, firstPaidAt: -1 }] }, 3],
  ] as const) {
    const held = { ...stored, version: "5", rebuild_at: String(rebuildAt) };
    const { store, writes } = database(watermark, [stored], [held], watermark, [held]);

    const result = await store.update({ ...input, asOf: week + 2, verifiedAt: week + 1 });
    assert.deepEqual(result, { state: "rebuild-required", current: { ...state, rebuildAt, version: 5 } });
    assert.deepEqual(await store.update({ ...change, expectedVersion: 5, revision: rebuildAt }), result);
    assert.deepEqual(writes, [[7, 4, rebuildAt]]);
  }
});

it("publishes the net change from removals, elapsed deadlines and corrected members together", async () => {
  const asOf = point.asOf + 1;
  const { store, writes } = database(
    watermark,
    [stored],
    [{ eligible: "2", converted: "1", observing: "1" }],
    [{ eligible: "1", converted: "1", observing: "-1" }],
    [{ eligible: "1", converted: "1", observing: "1" }],
    [{ ...stored, version: "5", revision: "3", as_of: String(asOf), converted: "3", observing: "2", batch_id: "next" }],
  );
  const changes = [
    { id: "gone", deleted: true } as const,
    { ...member, id: "operator", excluded: true },
    { ...member, id: "outside", joinedAt: scope.until, firstPaidAt: null },
    member,
    { id: "new", joinedAt: asOf, firstPaidAt: null },
  ];

  const result = await store.update({ ...change, asOf, changes });
  assert.deepEqual(result, {
    state: "published", current: { ...state, asOf, version: 5, revision: 3, converted: 3, observing: 2 },
  });
  assert.deepEqual(writes, [
    [7, point.asOf, ["gone", "operator", "outside", "one", "new"]],
    [7, asOf, point.asOf],
    [7, asOf, ["one", "new"], [0, asOf], [week - 1, null]],
    [7, 4, 3, asOf, week, 5, 3, 2, "next", "update"],
  ]);
});

it("propagates a failed final version check to the transaction boundary", async () => {
  const { store } = database(watermark, [stored], [{ eligible: "1", converted: "1", observing: "0" }], []);
  const changes = [{ id: member.id, deleted: true }] as const;

  await assert.rejects(store.update({ ...change, changes }), /cohort version conflict/);
});

it("withholds all three counts after a late purge and keeps the highest revision on retry", async () => {
  const floor = [{ minimum_revision: "5" }];
  const hidden = { ...stored, version: "5", rebuild_at: "5", eligible: null, converted: null, observing: null };
  const { store, writes } = database(
    watermark, [{ latest: "5" }], [], [{ deleted: "2", withheld: "2" }],
    [hidden],
    floor, [{ latest: "5" }], [{ deleted: "0", withheld: "0" }],
  );
  const deletion = { ...scope, id: member.id, revision: 1 };

  assert.deepEqual(await store.purgeMember(deletion), { minimumRevision: 5, deleted: 2, withheld: 2 });
  assert.deepEqual(await store.read(scope), {
    ...state, version: 5, rebuildAt: 5, eligible: null, converted: null, observing: null,
  });
  assert.deepEqual(await store.purgeMember(deletion), { minimumRevision: 5, deleted: 0, withheld: 0 });
  assert.deepEqual(writes, [["org", "sandbox", 5], ["org", "sandbox", "one", 5], ["org", "sandbox", "one", 5]]);
});

it("prevents older snapshots from initializing another period or recovering a purged period", async () => {
  const floor = [{ minimum_revision: "5" }];
  const hidden = { ...stored, version: "5", rebuild_at: "5", eligible: null, converted: null, observing: null };
  const { store, writes } = database(floor, floor, floor, [hidden], floor, [hidden]);

  await assert.rejects(store.initialize({ ...snapshot, from: 1 }), /stale cohort snapshot/);
  await assert.rejects(store.rebuild({ ...snapshot, expectedVersion: 5 }), /stale cohort snapshot/);
  const current = { ...state, version: 5, rebuildAt: 5, eligible: null, converted: null, observing: null };
  assert.deepEqual(await store.update(change), { state: "conflict", current });
  assert.deepEqual(await store.update({ ...change, expectedVersion: 5 }), { state: "rebuild-required", current });
  assert.deepEqual(writes, []);
});

it("rejects invalid purge input and aborts the transaction if a deleted row was not withheld", async () => {
  const { store } = database(watermark, [{ latest: null }], [], [{ deleted: "1", withheld: "0" }]);
  const deletion = { ...scope, id: member.id, revision: 1 };

  await assert.rejects(store.purgeMember({ ...deletion, id: "" }), /invalid cohort purge/);
  await assert.rejects(store.purgeMember({ ...deletion, revision: -1 }), /invalid cohort purge/);
  await assert.rejects(store.purgeMember(deletion), /cohort purge conflict/);
});
