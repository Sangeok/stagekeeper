import assert from "node:assert/strict";
import { it } from "node:test";

import { parseBearer } from "@harness/shared/tokens/format.mjs";
import type { RequestRateFailure } from "@/server/result";
import { createConnectRequest, decideConnectRequest, findConnectedDevice, findConnectRequest, receiveConnectRequest } from "./device-connect";
import { hashToken } from "./token-crypto";

type ConnectDb = Parameters<typeof createConnectRequest>[0];
type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const at = new Date("2026-12-06T09:00:00.000Z");
const later = (ms: number) => new Date(at.getTime() + ms);
const MINUTE = 60_000;

function compare(value: unknown, operator: string, bound: unknown): boolean {
  if (value === null || value === undefined) return false;
  const left = value instanceof Date ? value.getTime() : value as number, right = bound instanceof Date ? bound.getTime() : bound as number;
  return operator === "lt" ? left < right : operator === "lte" ? left <= right : operator === "gt" ? left > right : left >= right;
}

function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return (condition as Where[]).some((branch) => matches(row, branch));
    const value = row[key];
    if (condition instanceof Date) return value instanceof Date && value.getTime() === condition.getTime();
    if (condition !== null && typeof condition === "object") return Object.entries(condition).every(([operator, bound]) => compare(value, operator, bound));
    return value === condition;
  });
}

const uniqueViolation = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

function connectStore(options: { collisions?: number; beforeReceive?: (requests: Row[]) => void; afterLookup?: (requests: Row[]) => void } = {}) {
  let collisions = options.collisions ?? 0, sequence = 0;
  const requests: Row[] = [], tokens: Row[] = [];
  const createCalls: Where[] = [], locks: string[] = [];
  const versions = new Map([["user-1", 0], ["user-2", 0]]);
  const restricted = new Set<string>();
  let databaseNow = at;
  const db = {
    $executeRaw: async (_strings: TemplateStringsArray, key: string) => { locks.push(key); return 1; },
    $queryRaw: async (sql: TemplateStringsArray) => sql.join("").includes("clock_timestamp") ? [{ now: databaseNow }] : [],
    user: { findUnique: async ({ where }: { where: { id: string } }) => {
      const webSessionVersion = versions.get(where.id);
      return webSessionVersion === undefined ? null : { webSessionVersion, restrictedAt: restricted.has(where.id) ? at : null };
    } },
    deviceConnectRequest: {
      deleteMany: async ({ where }: { where: Where }) => {
        const removed = requests.filter((row) => matches(row, where));
        for (const row of removed) requests.splice(requests.indexOf(row), 1);
        return { count: removed.length };
      },
      findMany: async ({ where, orderBy, take }: { where: Where; orderBy?: { createdAt: "asc" }; take?: number }) => {
        const found = requests.filter((row) => matches(row, where));
        if (orderBy) found.sort((a, b) => (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime());
        return structuredClone(take === undefined ? found : found.slice(0, take));
      },
      findUnique: async ({ where }: { where: Where }) => {
        const row = structuredClone(requests.find((row) => matches(row, where)) ?? null);
        options.afterLookup?.(requests);
        return row;
      },
      create: async ({ data }: { data: Where }) => {
        createCalls.push(structuredClone(data));
        if (collisions > 0) { collisions--; throw uniqueViolation(); }
        if (requests.some((row) => row.code === data.code || row.secretHash === data.secretHash)) throw uniqueViolation();
        const row: Row = { polledAt: null, decidedAt: null, userId: null, tokenId: null, state: "pending", ...structuredClone(data), id: `request-${++sequence}` };
        requests.push(row);
        return structuredClone(row);
      },
      updateMany: async ({ where, data }: { where: Where; data: Row }) => {
        if (data.state === "received") options.beforeReceive?.(requests);
        const updated = requests.filter((row) => matches(row, where));
        for (const row of updated) Object.assign(row, structuredClone(data));
        return { count: updated.length };
      },
    },
    userToken: {
      create: async ({ data }: { data: Where }) => {
        const row: Row = { ...structuredClone(data), id: `token-${tokens.length + 1}` };
        tokens.push(row);
        return structuredClone(row);
      },
    },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
      const saved = { requests: structuredClone(requests), tokens: structuredClone(tokens) };
      try { return await work(db); }
      catch (error) {
        requests.splice(0, requests.length, ...saved.requests);
        tokens.splice(0, tokens.length, ...saved.tokens);
        throw error;
      }
    },
  };
  return { db: db as unknown as ConnectDb, requests, tokens, createCalls, locks, versions, restricted, setClock: (now: Date) => { databaseNow = now; } };
}

function seeded(overrides: Partial<Row> = {}, options?: Parameters<typeof connectStore>[0]) {
  const store = connectStore(options);
  store.requests.push({
    id: "seeded", code: "KXRT4829", secretHash: hashToken("receive-secret"), deviceName: "studio-mac", deviceOs: "macos", clientKey: "client",
    state: "pending", createdAt: at, expiresAt: later(10 * MINUTE), polledAt: null, decidedAt: null, userId: null, tokenId: null, ...overrides,
  });
  return store;
}

function counter(failure: RequestRateFailure | null = null) {
  const calls: string[] = [];
  return { calls, limit: async (userId: string) => { calls.push(userId); return failure; } };
}

const limited: RequestRateFailure = { ok: false, code: "RATE_LIMITED", retryAfterSec: 120, reason: "Request limit reached. Retry after 120 seconds." };

it("creates a pending request with a dashed eight-character code, a one-time secret stored only as its hash and a ten-minute expiry", async () => {
  const { db, requests } = connectStore();

  const result = await createConnectRequest(db, { name: "  studio-mac\x07\n", os: "macos", clientKey: "client" }, at);

  assert.ok(result.ok);
  const { code, secret, expiresAt, interval } = result.item;
  assert.match(code, new RegExp(`^[${ALPHABET}]{4}-[${ALPHABET}]{4}$`));
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([expiresAt, interval], [later(10 * MINUTE).toISOString(), 2]);
  assert.equal(requests.length, 1);
  assert.deepEqual(
    { code: requests[0].code, secretHash: requests[0].secretHash, deviceName: requests[0].deviceName, deviceOs: requests[0].deviceOs, clientKey: requests[0].clientKey, createdAt: requests[0].createdAt, expiresAt: requests[0].expiresAt },
    { code: code.replace("-", ""), secretHash: hashToken(secret), deviceName: "studio-mac", deviceOs: "macos", clientKey: "client", createdAt: at, expiresAt: later(10 * MINUTE) },
  );
  assert.equal(JSON.stringify(requests).includes(secret), false);
});

it("draws every code character from the unambiguous alphabet", async () => {
  const { db } = connectStore();
  const seen = new Set<string>();

  for (let index = 0; index < 60; index++) {
    const result = await createConnectRequest(db, { name: "pc", os: "linux", clientKey: `client-${index}` }, at);
    assert.ok(result.ok);
    for (const character of result.item.code.replace("-", "")) seen.add(character);
  }

  assert.ok([...seen].every((character) => ALPHABET.includes(character)), [...seen].join(""));
  assert.ok(seen.size > 16);
});

it("refuses an empty or over-long device name and an unknown OS without storing a request", async () => {
  for (const input of [
    { name: "", os: "macos" }, { name: " \t\x00 ", os: "macos" }, { name: "a".repeat(65), os: "macos" },
    { name: "pc", os: "darwin" }, { name: "pc", os: "" }, { name: 7, os: "linux" }, { name: "pc", os: null },
  ]) {
    const { db, requests } = connectStore();

    const result = await createConnectRequest(db, { ...input, clientKey: "client" } as unknown as Parameters<typeof createConnectRequest>[1], at);

    assert.equal(result.ok, false, JSON.stringify(input));
    assert.equal("code" in result && result.code, false, JSON.stringify(input));
    assert.deepEqual(requests, [], JSON.stringify(input));
  }
  const { db } = connectStore();
  for (const [name, os] of [["a".repeat(64), "windows"], ["build box", "other"]]) assert.ok((await createConnectRequest(db, { name, os, clientKey: name }, at)).ok);
});

it("refuses the eleventh request from one client within ten minutes until its oldest request leaves the window", async () => {
  const { db, requests } = connectStore();
  for (let index = 0; index < 10; index++) assert.ok((await createConnectRequest(db, { name: "pc", os: "linux", clientKey: "busy" }, later(index * MINUTE / 2))).ok);
  const now = later(6 * MINUTE);

  const refused = await createConnectRequest(db, { name: "pc", os: "linux", clientKey: "busy" }, now);

  assert.deepEqual(refused, { ok: false, code: "RATE_LIMITED", retryAfterSec: 240, reason: "Request limit reached. Retry after 240 seconds." });
  assert.equal(requests.length, 10);
  assert.ok((await createConnectRequest(db, { name: "pc", os: "linux", clientKey: "other" }, now)).ok);
  assert.ok((await createConnectRequest(db, { name: "pc", os: "linux", clientKey: "busy" }, later(10 * MINUTE + 1))).ok);
});

it("takes the per-client advisory lock inside the transaction before counting and inserting", async () => {
  const { db, locks, requests } = connectStore();
  const order: string[] = [];
  const inner = db as unknown as { $transaction: (work: (tx: unknown) => Promise<unknown>) => Promise<unknown>; $executeRaw: (...args: unknown[]) => Promise<number> };
  const transaction = inner.$transaction.bind(inner), execute = inner.$executeRaw.bind(inner);
  inner.$transaction = async (work) => { order.push("begin"); const result = await transaction(work); order.push("end"); return result; };
  inner.$executeRaw = async (...args) => { order.push("lock"); return execute(...args); };

  assert.ok((await createConnectRequest(db, { name: "pc", os: "linux", clientKey: "client-a" }, at)).ok);

  assert.deepEqual(order, ["begin", "lock", "end"]);
  assert.deepEqual(locks, ["client-a"]);
  assert.equal(requests.length, 1);
});

it("reads the connected device from its token, falling back to other when no OS was stored", async () => {
  const rows: Record<string, { label: string; deviceOs: string | null }> = { a: { label: "studio-mac", deviceOs: "macos" }, b: { label: "old", deviceOs: null }, c: { label: "odd", deviceOs: "beos" } };
  const db = { userToken: { findUnique: async ({ where }: { where: { id: string } }) => rows[where.id] ?? null } };

  assert.deepEqual(await findConnectedDevice(db as never, "a"), { name: "studio-mac", os: "macos" });
  assert.deepEqual(await findConnectedDevice(db as never, "b"), { name: "old", os: "other" });
  assert.deepEqual(await findConnectedDevice(db as never, "c"), { name: "odd", os: "other" });
  assert.equal(await findConnectedDevice(db as never, "missing"), null);
});

it("deletes requests whose expiry passed more than a day ago when a new request is created", async () => {
  const { db, requests } = connectStore();
  const day = 24 * 60 * MINUTE;
  requests.push(
    { id: "stale", code: "AAAAAAAA", secretHash: "a", clientKey: "x", state: "received", createdAt: later(-day - 11 * MINUTE), expiresAt: later(-day - MINUTE) },
    { id: "recent", code: "BBBBBBBB", secretHash: "b", clientKey: "x", state: "denied", createdAt: later(-day + 9 * MINUTE), expiresAt: later(-day + 19 * MINUTE) },
  );

  assert.ok((await createConnectRequest(db, { name: "pc", os: "linux", clientKey: "client" }, at)).ok);

  assert.deepEqual(requests.map((row) => row.id).sort(), ["recent", "request-1"]);
});

it("draws a new code after a unique collision and gives up after five attempts", async () => {
  const retried = connectStore({ collisions: 4 });
  const result = await createConnectRequest(retried.db, { name: "pc", os: "linux", clientKey: "client" }, at);
  assert.ok(result.ok);
  assert.equal(retried.createCalls.length, 5);
  assert.equal(retried.requests.length, 1);

  const exhausted = connectStore({ collisions: 5 });
  await assert.rejects(createConnectRequest(exhausted.db, { name: "pc", os: "linux", clientKey: "client" }, at), { code: "P2002" });
  assert.equal(exhausted.createCalls.length, 5);
  assert.deepEqual(exhausted.requests, []);
});

it("finds a waiting request from a lowercase, spaced or dashed code after consuming the caller's code budget", async () => {
  for (const code of ["KXRT-4829", "kxrt 4829", " kxrt4829 ", "k-x-r-t-4-8-2-9"]) {
    const { db, requests } = seeded();
    const budget = counter();

    const found = await findConnectRequest(db, budget.limit, { userId: "user-1", code }, later(MINUTE));

    assert.deepEqual(found, { ok: true, item: { name: "studio-mac", os: "macos", requestedAt: at.toISOString() } }, code);
    assert.deepEqual(budget.calls, ["user-1"], code);
    assert.deepEqual([requests[0].state, requests[0].userId], ["pending", null], code);
  }
});

it("reports no match for a wrong, malformed or already decided code and expired from the expiry instant, each after consuming the budget", async () => {
  for (const [overrides, code, when, reason] of [
    [{}, "KXRT-4822", later(MINUTE), "no-match"],
    [{}, "KXRT-482", later(MINUTE), "no-match"],
    [{}, "", later(MINUTE), "no-match"],
    [{ state: "allowed", userId: "user-2", decidedAt: at }, "KXRT-4829", later(MINUTE), "no-match"],
    [{ state: "denied", userId: "user-2", decidedAt: at }, "KXRT-4829", later(MINUTE), "no-match"],
    [{ state: "received", userId: "user-2", decidedAt: at, tokenId: "t" }, "KXRT-4829", later(MINUTE), "no-match"],
    [{}, "KXRT-4829", later(10 * MINUTE), "expired"],
    [{}, "KXRT-4829", later(60 * MINUTE), "expired"],
  ] as const) {
    const { db } = seeded(overrides);
    const budget = counter();

    assert.deepEqual(await findConnectRequest(db, budget.limit, { userId: "user-1", code }, when), { ok: false, reason }, JSON.stringify([overrides, code]));
    assert.deepEqual(budget.calls, ["user-1"]);
  }
});

it("returns the code budget refusal without looking the code up or deciding", async () => {
  const { db, requests } = seeded();
  const before = structuredClone(requests);
  const budget = counter(limited);

  assert.deepEqual(await findConnectRequest(db, budget.limit, { userId: "user-1", code: "KXRT-4829" }, later(MINUTE)), limited);
  assert.deepEqual(await decideConnectRequest(db, budget.limit, { userId: "user-1", webSessionVersion: 0, code: "KXRT-4829", decision: "allow" }, later(MINUTE)), limited);

  assert.deepEqual(requests, before);
  assert.deepEqual(budget.calls, ["user-1", "user-1"]);
});

it("allows or denies a waiting request once, recording who decided and when", async () => {
  for (const [decision, state] of [["allow", "allowed"], ["deny", "denied"]] as const) {
    const { db, requests } = seeded();
    const budget = counter();

    assert.deepEqual(await decideConnectRequest(db, budget.limit, { userId: "user-1", webSessionVersion: 0, code: "kxrt-4829", decision }, later(MINUTE)), { ok: true, item: null });
    assert.deepEqual([requests[0].state, requests[0].userId, requests[0].decidedAt], [state, "user-1", later(MINUTE)]);

    for (const second of ["allow", "deny"] as const) {
      assert.deepEqual(await decideConnectRequest(db, budget.limit, { userId: "user-2", webSessionVersion: 0, code: "KXRT4829", decision: second }, later(2 * MINUTE)), { ok: false, reason: "no-match" });
    }
    assert.deepEqual([requests[0].state, requests[0].userId, requests[0].decidedAt], [state, "user-1", later(MINUTE)]);
    assert.deepEqual(budget.calls, ["user-1", "user-2", "user-2"]);
  }
});

it("refuses to decide an expired request and leaves it pending", async () => {
  const { db, requests } = seeded();

  assert.deepEqual(await decideConnectRequest(db, counter().limit, { userId: "user-1", webSessionVersion: 0, code: "KXRT-4829", decision: "allow" }, later(10 * MINUTE)), { ok: false, reason: "expired" });

  assert.deepEqual([requests[0].state, requests[0].userId, requests[0].decidedAt], ["pending", null, null]);
});

it("decides only once when another decision lands between the lookup and the update", async () => {
  const { requests, db } = seeded({}, { afterLookup: (rows) => Object.assign(rows[0], { state: "denied", userId: "user-2", decidedAt: at }) });
  assert.deepEqual(await decideConnectRequest(db, counter().limit, { userId: "user-1", webSessionVersion: 0, code: "KXRT-4829", decision: "allow" }, later(MINUTE)), { ok: false, reason: "no-match" });

  assert.deepEqual([requests[0].state, requests[0].userId], ["denied", "user-2"]);
});

it("refuses to approve with an ended session while a new login can approve the same pending request", async () => {
  const { db, requests, versions } = seeded();
  versions.set("user-1", 1);
  const input = { userId: "user-1", code: "KXRT-4829", decision: "allow" } as const;
  assert.deepEqual(await decideConnectRequest(db, counter().limit, { ...input, webSessionVersion: 0 }, later(MINUTE)),
    { ok: false, reason: "session-ended" });
  assert.deepEqual([requests[0].state, requests[0].userId, requests[0].decidedAt], ["pending", null, null]);
  assert.deepEqual(await decideConnectRequest(db, counter().limit, { ...input, webSessionVersion: 1 }, later(MINUTE)),
    { ok: true, item: null });
  assert.deepEqual([requests[0].state, requests[0].userId, requests[0].decidedAt], ["allowed", "user-1", later(MINUTE)]);
});

it("does not extend approval or receipt eligibility when the request expires at the database clock", async () => {
  const approval = seeded();
  const receipt = seeded({ state: "allowed", userId: "user-1", decidedAt: at });
  const requestAt = later(10 * MINUTE - 1);
  for (const store of [approval, receipt]) store.setClock(later(10 * MINUTE));
  assert.deepEqual(await decideConnectRequest(approval.db, counter().limit, {
    userId: "user-1", code: "KXRT-4829", decision: "allow", webSessionVersion: 0,
  }, requestAt), { ok: false, reason: "expired" });
  assert.deepEqual([approval.requests[0].state, approval.requests[0].userId], ["pending", null]);
  assert.deepEqual(await receiveConnectRequest(receipt.db, { secret: "receive-secret" }, requestAt), { state: "expired" });
  assert.deepEqual([receipt.requests[0].state, receipt.requests[0].polledAt], ["allowed", requestAt]);
  assert.deepEqual(receipt.tokens, []);
});

it("blocks approval and receipt for a restricted account without touching the approval state or minting a token", async () => {
  const approval = seeded();
  const receipt = seeded({ state: "allowed", userId: "user-1", decidedAt: at });
  for (const store of [approval, receipt]) store.restricted.add("user-1");
  assert.deepEqual(await decideConnectRequest(approval.db, counter().limit, {
    userId: "user-1", code: "KXRT-4829", decision: "allow", webSessionVersion: 0,
  }, later(MINUTE)), { ok: false, reason: "account-restricted" });
  assert.deepEqual([approval.requests[0].state, approval.requests[0].userId], ["pending", null]);
  assert.deepEqual(await receiveConnectRequest(receipt.db, { secret: "receive-secret" }, later(MINUTE)), { state: "denied" });
  assert.deepEqual([receipt.requests[0].state, receipt.requests[0].tokenId], ["allowed", null]);
  assert.deepEqual(receipt.tokens, []);
});

it("rejects an unknown decision before consuming the budget", async () => {
  const { db, requests } = seeded();
  const before = structuredClone(requests);
  const budget = counter();

  await assert.rejects(decideConnectRequest(db, budget.limit, { userId: "user-1", webSessionVersion: 0, code: "KXRT-4829", decision: "maybe" as "allow" }, later(MINUTE)));

  assert.deepEqual(budget.calls, []);
  assert.deepEqual(requests, before);
});

it("answers unknown for a secret that matches no request", async () => {
  const { db, requests } = seeded();
  const before = structuredClone(requests);

  for (const secret of ["other-secret", "", 7]) {
    assert.deepEqual(await receiveConnectRequest(db, { secret } as { secret: string }, later(MINUTE)), { state: "unknown" });
  }

  assert.deepEqual(requests, before);
});

it("reports pending, asks a poll within two seconds of the previous one to slow down and answers again after the interval", async () => {
  const { db, requests } = seeded();

  assert.deepEqual(await receiveConnectRequest(db, { secret: "receive-secret" }, later(MINUTE)), { state: "pending" });
  assert.deepEqual(requests[0].polledAt, later(MINUTE));
  assert.deepEqual(await receiveConnectRequest(db, { secret: "receive-secret" }, later(MINUTE + 500)), { state: "slow-down", retryAfterSec: 2 });
  assert.deepEqual(await receiveConnectRequest(db, { secret: "receive-secret" }, later(MINUTE + 1500)), { state: "slow-down", retryAfterSec: 1 });
  assert.deepEqual(requests[0].polledAt, later(MINUTE));
  assert.deepEqual(await receiveConnectRequest(db, { secret: "receive-secret" }, later(MINUTE + 2000)), { state: "pending" });
  assert.deepEqual(requests[0].polledAt, later(MINUTE + 2000));
});

it("reports denied, used and expired states without issuing a token", async () => {
  for (const [overrides, when, state] of [
    [{ state: "denied", userId: "user-1", decidedAt: at }, later(MINUTE), "denied"],
    [{ state: "received", userId: "user-1", decidedAt: at, tokenId: "token-0" }, later(MINUTE), "used"],
    [{}, later(10 * MINUTE), "expired"],
    [{ state: "allowed", userId: "user-1", decidedAt: at }, later(10 * MINUTE), "expired"],
    [{ state: "denied", userId: "user-1", decidedAt: at }, later(10 * MINUTE), "denied"],
  ] as const) {
    const { db, tokens, requests } = seeded(overrides);

    assert.deepEqual(await receiveConnectRequest(db, { secret: "receive-secret" }, when), { state }, JSON.stringify(overrides));

    assert.deepEqual(tokens, []);
    assert.equal(requests[0].state, "state" in overrides ? overrides.state : "pending");
  }
});

it("issues one user token for an allowed request, names it after the device and answers used afterwards", async () => {
  const { db, tokens, requests } = seeded({ state: "allowed", userId: "user-1", decidedAt: at });

  const connected = await receiveConnectRequest(db, { secret: "receive-secret" }, later(MINUTE));

  assert.equal(connected.state, "connected");
  if (connected.state !== "connected") return;
  assert.equal(parseBearer(`Bearer ${connected.token}`), connected.token);
  assert.deepEqual(connected.device, { name: "studio-mac", os: "macos" });
  assert.equal(tokens.length, 1);
  assert.deepEqual(tokens[0], { id: "token-1", userId: "user-1", hash: hashToken(connected.token), label: "studio-mac", deviceOs: "macos", usageTrackingStartedAt: later(MINUTE) });
  assert.deepEqual([requests[0].state, requests[0].tokenId], ["received", "token-1"]);
  assert.equal(JSON.stringify(requests).includes(connected.token), false);

  assert.deepEqual(await receiveConnectRequest(db, { secret: "receive-secret" }, later(MINUTE + 2000)), { state: "used" });
  assert.equal(tokens.length, 1);
});

it("answers used and keeps no token when a concurrent receive moved the request first", async () => {
  const store = connectStore({ beforeReceive: (requests) => Object.assign(requests[0], { state: "received", tokenId: "token-other" }) });
  store.requests.push({
    id: "seeded", code: "KXRT4829", secretHash: hashToken("receive-secret"), deviceName: "studio-mac", deviceOs: "macos", clientKey: "client",
    state: "allowed", createdAt: at, expiresAt: later(10 * MINUTE), polledAt: null, decidedAt: at, userId: "user-1", tokenId: null,
  });

  assert.deepEqual(await receiveConnectRequest(store.db, { secret: "receive-secret" }, later(MINUTE)), { state: "used" });

  assert.deepEqual(store.tokens, []);
});
