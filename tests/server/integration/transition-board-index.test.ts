import assert from "node:assert/strict";
import { it } from "node:test";
import { connections, fixture } from "./support";

it("installs the nonunique board transition index without changing duplicate events or owner deletion", async () => {
  const pool = connections(1);
  const [db] = pool.all;
  const fixtures: string[] = [];
  try {
    const [index] = await db.$queryRaw<{
      tableName: string;
      columns: string[];
      keyCount: number;
      attributeCount: number;
      method: string;
      unique: boolean;
      valid: boolean;
      ready: boolean;
      live: boolean;
      unconditional: boolean;
    }[]>`
      SELECT source.relname::text AS "tableName", attributes.columns, entry.indnkeyatts::int AS "keyCount",
        entry.indnatts::int AS "attributeCount", access.amname::text AS method, entry.indisunique AS "unique",
        entry.indisvalid AS valid, entry.indisready AS ready, entry.indislive AS live,
        entry.indpred IS NULL AND entry.indexprs IS NULL AS unconditional
      FROM pg_index entry
      JOIN pg_class source ON source.oid = entry.indrelid
      JOIN pg_namespace namespace ON namespace.oid = source.relnamespace
      JOIN pg_class catalog ON catalog.oid = entry.indexrelid
      JOIN pg_am access ON access.oid = catalog.relam
      CROSS JOIN LATERAL (
        SELECT array_agg(attribute.attname::text ORDER BY keypart.position) AS columns
        FROM unnest(entry.indkey) WITH ORDINALITY AS keypart(number, position)
        JOIN pg_attribute attribute ON attribute.attrelid = entry.indrelid AND attribute.attnum = keypart.number
      ) attributes
      WHERE namespace.nspname = current_schema() AND catalog.relname = 'TransitionEvent_boardItemId_idx'
    `;
    assert.deepEqual(index, {
      tableName: "TransitionEvent",
      columns: ["boardItemId"], keyCount: 1, attributeCount: 1, method: "btree",
      unique: false, valid: true, ready: true, live: true, unconditional: true,
    });

    const dropped = await fixture(db);
    fixtures.push(dropped.userId);
    const retained = await fixture(db);
    fixtures.push(retained.userId);
    const event = { actor: "pipeline", from: "implementing", to: "done", at: new Date("2026-10-02T03:00:00.000Z") };
    await db.transitionEvent.createMany({ data: [
      { ...event, boardItemId: dropped.boardItemId },
      { ...event, boardItemId: dropped.boardItemId },
      { ...event, boardItemId: retained.boardItemId },
    ] });
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: dropped.boardItemId, ...event } }), 2);

    await db.user.delete({ where: { id: dropped.userId } });
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: dropped.boardItemId } }), 0);
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: retained.boardItemId, ...event } }), 1);
  } finally {
    try {
      await db.user.deleteMany({ where: { id: { in: fixtures } } });
    } finally {
      await pool.disconnect();
    }
  }
});
