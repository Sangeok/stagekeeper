import assert from "node:assert/strict";
import { it } from "node:test";
import type { WebhookCheck } from "./polar";
import { DELIVERY_RETENTION_MS, processPolarWebhook, purgeWebhookDeliveries } from "./webhook";

const now = new Date("2026-12-21T00:00:00.000Z");

function fixture(check: WebhookCheck, options: { users?: string[]; syncFails?: boolean } = {}) {
  const deliveries = new Map<string, Date>();
  const synced: string[] = [];
  const db = {
    polarWebhookDelivery: {
      findUnique: async ({ where }: { where: { id: string } }) => deliveries.has(where.id) ? { id: where.id } : null,
      createMany: async ({ data }: { data: { id: string; expiresAt: Date }[] }) => { for (const row of data) deliveries.set(row.id, row.expiresAt); },
      deleteMany: async ({ where }: { where: { expiresAt: { lt: Date } } }) => {
        const expired = [...deliveries].filter(([, at]) => at < where.expiresAt.lt);
        for (const [id] of expired) deliveries.delete(id);
        return { count: expired.length };
      },
    },
    user: { findUnique: async ({ where }: { where: { id: string } }) => (options.users ?? ["u"]).includes(where.id) ? { id: where.id } : null },
  } as unknown as Parameters<typeof processPolarWebhook>[0]["db"];
  const deps = {
    db, gateway: { verifyWebhook: async () => check },
    sync: async (userId: string) => { if (options.syncFails) throw new Error("polar down"); synced.push(userId); },
  };
  const send = (id: string | undefined = "msg_1") => processPolarWebhook(deps, { body: "{}", headers: id ? { "webhook-id": id } : {}, now });
  return { db, deliveries, synced, send };
}

it("re-reads the subscriptions of the event's user and records the delivery", async () => {
  const f = fixture({ kind: "event", userId: "u" });
  assert.equal(await f.send(), "applied");
  assert.deepEqual(f.synced, ["u"]);
  assert.deepEqual(f.deliveries.get("msg_1"), new Date(now.getTime() + DELIVERY_RETENTION_MS));
});

it("handles one delivery id once", async () => {
  const f = fixture({ kind: "event", userId: "u" });
  await f.send();
  assert.equal(await f.send(), "duplicate");
  assert.deepEqual(f.synced, ["u"]);
});

it("rejects a failed signature check and a delivery without an id, and records neither", async () => {
  const invalid = fixture({ kind: "invalid" });
  assert.equal(await invalid.send(), "rejected");
  const unnamed = fixture({ kind: "event", userId: "u" });
  assert.equal(await unnamed.send(""), "rejected");
  assert.deepEqual([invalid.synced, invalid.deliveries.size, unnamed.synced, unnamed.deliveries.size], [[], 0, [], 0]);
});

it("accepts an event it does not use without reading Polar", async () => {
  const unknownType = fixture({ kind: "unknown" });
  assert.equal(await unknownType.send(), "ignored");
  assert.equal(unknownType.deliveries.size, 0);
  for (const userId of [null, "deleted-user"]) {
    const f = fixture({ kind: "event", userId });
    assert.equal(await f.send(), "ignored");
    assert.deepEqual(f.synced, []);
    assert.equal(f.deliveries.size, 1);
  }
});

it("leaves the delivery unrecorded when the re-read fails, so the retry is handled", async () => {
  const f = fixture({ kind: "event", userId: "u" }, { syncFails: true });
  await assert.rejects(f.send(), /polar down/);
  assert.equal(f.deliveries.size, 0);
});

it("removes only expired delivery records", async () => {
  const f = fixture({ kind: "event", userId: "u" });
  await f.send("old");
  const later = new Date(now.getTime() + DELIVERY_RETENTION_MS + 1);
  f.deliveries.set("fresh", new Date(later.getTime() + 1000));
  assert.equal(await purgeWebhookDeliveries(f.db, later), 1);
  assert.deepEqual([...f.deliveries.keys()], ["fresh"]);
});
