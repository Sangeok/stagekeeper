import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { parseBearer } from "@harness/shared/tokens/format.mjs";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import {
  activeUserCredential, createConnectRequest, decideConnectRequest, findConnectRequest, findUserTokenByHash, hashToken, receiveConnectRequest,
} from "../../../src/server/tokens/api";
import { limitConnectCode } from "../../../src/server/usage/api.server";
import { checkpoint, cleanup, connections } from "./support";

const MINUTE = 60_000;
const after = (at: Date, ms: number) => new Date(at.getTime() + ms);
const device = (clientKey: string) => ({ name: "studio-mac", os: "macos", clientKey });

async function newUser(db: PrismaClient): Promise<string> {
  return (await db.user.create({ data: { login: randomUUID(), githubId: -Math.floor(Math.random() * 2_000_000_000) } })).id;
}

async function started(db: PrismaClient, clientKey: string, at: Date) {
  const created = await createConnectRequest(db, device(clientKey), at);
  if (!created.ok) throw new Error(created.reason);
  return created.item;
}

async function release(db: PrismaClient, userIds: (string | undefined)[], clientKeys: string[]) {
  await db.deviceConnectRequest.deleteMany({ where: { clientKey: { in: clientKeys } } });
  for (const userId of userIds) await cleanup(db, userId);
}

it("connects a device once: a typed code finds the request, Allow decides it and the terminal receives one token", async () => {
  const pool = connections(1); const [db] = pool.all; const clientKey = randomUUID(); let userId: string | undefined;
  try {
    userId = await newUser(db);
    const at = new Date();
    const { code, secret } = await started(db, clientKey, at);
    const typed = code.toLowerCase().replace("-", " ");

    assert.deepEqual(await findConnectRequest(db, limitConnectCode, { userId, code: typed }, at), { ok: true, item: { name: "studio-mac", os: "macos", requestedAt: at.toISOString() } });
    assert.deepEqual(await receiveConnectRequest(db, { secret }, at), { state: "pending" });
    assert.deepEqual(await decideConnectRequest(db, limitConnectCode, { userId, code: typed, decision: "allow" }, at), { ok: true, item: null });
    assert.deepEqual(await decideConnectRequest(db, limitConnectCode, { userId, code, decision: "deny" }, at), { ok: false, reason: "no-match" });
    const connected = await receiveConnectRequest(db, { secret }, after(at, 2000));

    assert.equal(connected.state, "connected");
    if (connected.state !== "connected") return;
    assert.equal(parseBearer(`Bearer ${connected.token}`), connected.token);
    assert.deepEqual(connected.device, { name: "studio-mac", os: "macos" });
    const token = await db.userToken.findUniqueOrThrow({ where: { hash: hashToken(connected.token) } });
    assert.deepEqual([token.userId, token.label, token.deviceOs, token.sessionApprovals, token.expiresAt, token.revokedAt, token.parentTokenId], [userId, "studio-mac", "macos", true, null, null, null]);
    assert.deepEqual(activeUserCredential(await findUserTokenByHash(hashToken(connected.token), db), new Date()),
      { userId, tokenId: token.id, credentialId: token.id, delegated: false, sessionApprovals: true });
    const row = await db.deviceConnectRequest.findUniqueOrThrow({ where: { secretHash: hashToken(secret) } });
    assert.deepEqual([row.state, row.userId, row.tokenId, row.code], ["received", userId, token.id, code.replace("-", "")]);
    assert.deepEqual(await receiveConnectRequest(db, { secret }, after(at, 4000)), { state: "used" });
    assert.equal(await db.userToken.count({ where: { userId } }), 1);
  } finally { try { await release(db, [userId], [clientKey]); } finally { await pool.disconnect(); } }
});

it("a denied request tells the terminal it was denied and issues nothing", async () => {
  const pool = connections(1); const [db] = pool.all; const clientKey = randomUUID(); let userId: string | undefined;
  try {
    userId = await newUser(db);
    const at = new Date();
    const { code, secret } = await started(db, clientKey, at);

    assert.deepEqual(await decideConnectRequest(db, limitConnectCode, { userId, code, decision: "deny" }, at), { ok: true, item: null });
    assert.deepEqual(await decideConnectRequest(db, limitConnectCode, { userId, code, decision: "allow" }, at), { ok: false, reason: "no-match" });

    assert.deepEqual(await receiveConnectRequest(db, { secret }, at), { state: "denied" });
    const row = await db.deviceConnectRequest.findUniqueOrThrow({ where: { secretHash: hashToken(secret) } });
    assert.deepEqual([row.state, row.userId, row.tokenId], ["denied", userId, null]);
    assert.equal(await db.userToken.count({ where: { userId } }), 0);
  } finally { try { await release(db, [userId], [clientKey]); } finally { await pool.disconnect(); } }
});

it("an expired request cannot be found, decided or received and stays pending", async () => {
  const pool = connections(1); const [db] = pool.all; const clientKey = randomUUID(); let userId: string | undefined;
  try {
    userId = await newUser(db);
    const at = new Date();
    const { code, secret } = await started(db, clientKey, at);
    const expiry = after(at, 10 * MINUTE);

    assert.deepEqual(await findConnectRequest(db, limitConnectCode, { userId, code }, expiry), { ok: false, reason: "expired" });
    assert.deepEqual(await decideConnectRequest(db, limitConnectCode, { userId, code, decision: "allow" }, expiry), { ok: false, reason: "expired" });
    assert.deepEqual(await receiveConnectRequest(db, { secret }, expiry), { state: "expired" });

    const row = await db.deviceConnectRequest.findUniqueOrThrow({ where: { secretHash: hashToken(secret) } });
    assert.deepEqual([row.state, row.userId, row.tokenId], ["pending", null, null]);
    assert.equal(await db.userToken.count({ where: { userId } }), 0);
  } finally { try { await release(db, [userId], [clientKey]); } finally { await pool.disconnect(); } }
});

it("refuses the eleventh request from one client within ten minutes and still admits another client", async () => {
  const pool = connections(1); const [db] = pool.all; const busy = randomUUID(), other = randomUUID();
  try {
    const at = new Date();
    for (let index = 0; index < 10; index++) await started(db, busy, after(at, index * 1000));

    const refused = await createConnectRequest(db, device(busy), after(at, 20_000));

    assert.ok(!refused.ok && refused.code === "RATE_LIMITED", JSON.stringify(refused));
    if (refused.ok || refused.code !== "RATE_LIMITED") return;
    assert.equal(refused.retryAfterSec, 580);
    assert.equal(await db.deviceConnectRequest.count({ where: { clientKey: busy } }), 10);
    assert.ok((await createConnectRequest(db, device(other), after(at, 20_000))).ok);
  } finally { try { await release(db, [], [busy, other]); } finally { await pool.disconnect(); } }
});

it("admits exactly ten of twelve parallel requests from one client", async () => {
  const pool = connections(12); const clientKey = randomUUID();
  try {
    const at = new Date();
    const results = await Promise.all(pool.all.map((db) => createConnectRequest(db, device(clientKey), at)));

    assert.equal(results.filter((result) => result.ok).length, 10);
    assert.equal(results.filter((result) => !result.ok && result.code === "RATE_LIMITED").length, 2);
    assert.equal(await pool.all[0].deviceConnectRequest.count({ where: { clientKey } }), 10);
  } finally { try { await release(pool.all[0], [], [clientKey]); } finally { await pool.disconnect(); } }
});

it("refuses one user's eleventh code entry within the window even for the right code, without touching the request or the account budget", async () => {
  const pool = connections(1); const [db] = pool.all; const clientKey = randomUUID(); let userId: string | undefined, otherId: string | undefined;
  try {
    userId = await newUser(db); otherId = await newUser(db);
    const at = new Date();
    const { code } = await started(db, clientKey, at);
    const wrong = code.startsWith("A") ? "B" + code.slice(1) : "A" + code.slice(1);
    for (let attempt = 0; attempt < 10; attempt++) {
      assert.deepEqual(await findConnectRequest(db, limitConnectCode, { userId, code: wrong }, at), { ok: false, reason: "no-match" });
    }

    const found = await findConnectRequest(db, limitConnectCode, { userId, code }, at);
    const decided = await decideConnectRequest(db, limitConnectCode, { userId, code, decision: "allow" }, at);

    for (const refused of [found, decided]) {
      assert.ok(!refused.ok && "code" in refused && refused.code === "RATE_LIMITED", JSON.stringify(refused));
    }
    const row = await db.deviceConnectRequest.findUniqueOrThrow({ where: { code: code.replace("-", "") } });
    assert.deepEqual([row.state, row.userId], ["pending", null]);
    assert.deepEqual((await db.requestRateWindow.findMany({ where: { ownerUserId: userId } })).map((window) => [window.scope, window.count]), [["connect-code", 10]]);
    assert.ok((await findConnectRequest(db, limitConnectCode, { userId: otherId, code }, at)).ok);
  } finally { try { await release(db, [userId, otherId], [clientKey]); } finally { await pool.disconnect(); } }
});

it("tells a poll within two seconds of the previous one to slow down and answers unknown for a secret that matches nothing", async () => {
  const pool = connections(1); const [db] = pool.all; const clientKey = randomUUID();
  try {
    const at = new Date();
    const { secret } = await started(db, clientKey, at);

    assert.deepEqual(await receiveConnectRequest(db, { secret }, at), { state: "pending" });
    assert.deepEqual(await receiveConnectRequest(db, { secret }, after(at, 1000)), { state: "slow-down", retryAfterSec: 1 });
    assert.deepEqual(await receiveConnectRequest(db, { secret }, after(at, 2000)), { state: "pending" });
    assert.deepEqual(await receiveConnectRequest(db, { secret: randomUUID() }, after(at, 4000)), { state: "unknown" });

    const row = await db.deviceConnectRequest.findUniqueOrThrow({ where: { secretHash: hashToken(secret) } });
    assert.equal(row.polledAt?.getTime(), after(at, 2000).getTime());
  } finally { try { await release(db, [], [clientKey]); } finally { await pool.disconnect(); } }
});

it("two receipts racing for one allowed request leave exactly one token, held by the request", async () => {
  const pool = connections(2); const [a, b] = pool.all; const clientKey = randomUUID(); let userId: string | undefined;
  const gate = checkpoint(); let first: ReturnType<typeof receiveConnectRequest> | undefined;
  try {
    userId = await newUser(a);
    const at = new Date();
    const { code, secret } = await started(a, clientKey, at);
    assert.ok((await decideConnectRequest(a, limitConnectCode, { userId, code, decision: "allow" }, at)).ok);
    const paused = a.$extends({ query: { userToken: { async create({ args, query }) { const row = await query(args); await gate.hook(); return row; } } } }) as unknown as PrismaClient;

    first = receiveConnectRequest(paused, { secret }, at); await gate.entered();
    const second = await receiveConnectRequest(b, { secret }, after(at, 3000));
    gate.release();
    const results = [await first, second];

    assert.deepEqual(results.map((result) => result.state).sort(), ["connected", "used"]);
    const tokens = await a.userToken.findMany({ where: { userId } });
    assert.equal(tokens.length, 1);
    const winner = results.find((result) => result.state === "connected");
    assert.ok(winner?.state === "connected" && tokens[0].hash === hashToken(winner.token));
    assert.equal((await a.deviceConnectRequest.findUniqueOrThrow({ where: { secretHash: hashToken(secret) } })).tokenId, tokens[0].id);
  } finally { try { gate.release(); await Promise.allSettled([first]); await release(a, [userId], [clientKey]); } finally { await pool.disconnect(); } }
});
