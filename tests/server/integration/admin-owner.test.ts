import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { runOwnerRegistration } from "../../../src/server/admin/api";
import { serveAdmin } from "../../../src/server/admin/handler";
import { checkpoint, connections, testDatabaseUrl } from "./support";

const origin = "https://stagekeeper.dev";
const permissions = ["analytics.read", "pipelines.metrics", "billing.metrics", "members.list", "members.read", "members.billing", "operations.read", "audit.read", "members.projects", "projects.read", "members.milestones", "pipelines.read", "members.history", "members.device.revoke", "members.sessions.end", "members.plan", "members.restrict", "members.restore", "operators.manage", "members.delete", "operations.notices", "operations.settings"];
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

async function fixture(t: TestContext) {
  const pool = connections(2);
  const [db, peer] = pool.all;
  const owner = randomInt(2_100_000_000, 2_110_000_000);
  const other = owner + 1;
  const pair = generateKeyPairSync("ed25519");
  const secret = randomBytes(20);
  const nonces: string[] = [];
  const previous = process.env;
  process.env = {
    ...previous, ADMIN_REALM: "production", VERCEL_ENV: "production", ADMIN_SERVICE_ORIGIN: origin,
    ADMIN_OWNER_GITHUB_ID: String(owner), ADMIN_OWNER_AUTH: "github", DATABASE_URL: testDatabaseUrl(),
    ADMIN_VERIFY_KEY: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_OTP_KEYS: JSON.stringify({ [owner]: secret.toString("hex"), [other]: secret.toString("hex") }),
  };
  delete process.env.ADMIN_OWNER_CANDIDATE_IDS;
  t.after(async () => {
    process.env = previous;
    try {
      await db.adminAccessLog.deleteMany({ where: { OR: [{ requestId: { in: nonces } }, { targetOperatorId: { in: [owner, other] } }] } });
      await db.adminNonce.deleteMany({ where: { id: { in: nonces } } });
      await db.adminChangeTicket.deleteMany({ where: { operatorId: { in: [owner, other] } } });
      await db.adminOperator.deleteMany({ where: { githubId: { in: [owner, other] } } });
      await db.user.deleteMany({ where: { githubId: { in: [owner, other] } } });
    } finally { await pool.disconnect(); }
  });
  const request = (action: "register" | "activate" | "revoke" | "rotate", revision?: number | null) => ({
    action, githubId: owner,
    ...(revision === undefined ? {} : { apply: { expectedRevision: revision, confirmation: [action, owner, revision ?? "absent", process.env.ADMIN_OWNER_AUTH].join(":") } }),
  });
  const sendRequest = (action: string, input?: unknown, session = "", url = origin) => {
    const path = "/api/admin/v1/" + action;
    const method = action === "access" ? "GET" : "POST";
    const raw = method === "GET" ? "" : JSON.stringify(input ?? {});
    const nonce = randomUUID();
    const time = String(Date.now());
    nonces.push(nonce);
    const proof = sign(null, Buffer.from(["stagekeeper-admin-v1", "production", origin, method, path, time, nonce, hash(session), hash(raw)].join("\n")), pair.privateKey).toString("base64url");
    return new Request(url + path, { method, body: method === "GET" ? undefined : raw, headers: {
      host: new URL(origin).host, "x-admin-time": time, "x-admin-nonce": nonce, "x-admin-proof": proof, "x-admin-session": session,
    } });
  };
  const send = (action: string, input?: unknown, session?: string, url?: string) => serveAdmin(sendRequest(action, input, session, url), db);
  const register = (action: "register" | "activate" | "revoke" | "rotate", revision?: number | null, client = db) => runOwnerRegistration(client, request(action, revision));
  const sessions = () => db.adminSession.count({ where: { operatorId: owner } });
  const otp = () => {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
    const mac = createHmac("sha1", secret).update(counter).digest();
    return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
  };
  const login = async () => {
    const response = await send("session/begin", { githubId: owner });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ["session"]);
    return body.session as string;
  };
  return { db, peer, owner, other, request, send, sendRequest, register, sessions, otp, login };
}

it("registers only the configured owner, confirms activation and rejects legacy sessions, replay, downgrade and restricted accounts", async t => {
  const f = await fixture(t);
  assert.equal((await f.send("session/begin", { githubId: f.owner })).status, 403);
  assert.deepEqual(await f.register("register"), { status: "ready", state: "absent", revision: null, sessions: 0 });
  assert.equal(await f.db.adminOperator.count({ where: { githubId: f.owner } }), 0);
  assert.equal((await f.register("register", null)).status, "applied");
  assert.equal((await f.send("session/begin", { githubId: f.owner })).status, 403);
  assert.equal((await f.register("activate", 1)).status, "conflict");
  assert.equal((await f.register("activate", 0)).status, "applied");
  await f.db.adminOperator.create({ data: { githubId: f.other, active: true, permissions } });
  const legacy = randomBytes(32).toString("base64url");
  await f.db.adminSession.create({ data: { digest: hash(legacy), operatorId: f.other, verified: true, expiresAt: new Date(Date.now() + 60_000) } });
  assert.equal((await f.send("access", undefined, legacy)).status, 401);
  assert.equal((await f.send("session/begin", { githubId: f.other })).status, 403);
  assert.equal((await f.send("session/begin", { githubId: f.owner }, "", "http://stagekeeper.dev")).status, 403);
  const signed = f.sendRequest("session/begin", { githubId: f.owner });
  const response = await serveAdmin(signed.clone(), f.db);
  assert.equal(response.status, 200);
  const { session } = await response.json();
  assert.equal((await serveAdmin(signed, f.db)).status, 403);
  const access = await f.send("access", undefined, session);
  assert.equal(access.status, 200);
  const data = await access.json();
  assert.equal(data.owner, true);
  assert.equal(data.authentication, "github");
  assert.deepEqual(data.permissions.toSorted(), permissions.toSorted());
  process.env.ADMIN_OWNER_AUTH = "typo";
  assert.equal((await f.send("access", undefined, session)).status, 403);
  assert.equal(await f.sessions(), 0);
  process.env.ADMIN_OWNER_AUTH = "github";
  assert.equal((await f.send("access", undefined, session)).status, 401);
  const fresh = await f.login();
  await f.db.adminOperator.update({ where: { githubId: f.owner }, data: { permissions: ["members.list"] } });
  assert.equal((await f.send("access", undefined, fresh)).status, 401);
  assert.equal((await f.send("session/begin", { githubId: f.owner })).status, 403);
  await f.db.adminOperator.update({ where: { githubId: f.owner }, data: { permissions } });
  const valid = await f.login();
  await f.db.user.create({ data: { githubId: f.owner, login: randomUUID(), restrictedAt: new Date() } });
  assert.equal((await f.send("access", undefined, valid)).status, 401);
  assert.equal(await f.sessions(), 0);
  assert.equal((await f.register("revoke", 1)).status, "applied");
  assert.equal((await f.send("session/begin", { githubId: f.owner })).status, 403);
});

it("requires explicit confirmation without OTP only for GitHub owner changes and revokes old sessions on mode switch", async t => {
  const f = await fixture(t);
  assert.equal((await f.register("register", null)).status, "applied");
  assert.equal((await f.register("activate", 0)).status, "applied");
  const session = await f.login();
  process.env.ADMIN_OWNER_CANDIDATE_IDS = String(f.other);
  const registration = { intent: { action: "operator_register", operatorId: f.other, role: "support" }, reasonCode: "onboarding" };
  const denied = await f.send("changes/preview", { ...registration, intent: { ...registration.intent, role: "admin" } }, session);
  assert.equal(denied.status, 403);
  const response = await f.send("changes/preview", registration, session);
  assert.equal(response.status, 200);
  const preview = await response.json();
  assert.equal(preview.confirmationMode, "github");
  const apply = { ...registration, requestId: preview.requestId, confirmed: true };
  assert.equal((await f.send("changes/apply", { ...apply, otp: f.otp() }, session)).status, 400);
  assert.equal((await f.send("changes/apply", { ...apply, confirmed: false }, session)).status, 400);
  assert.equal(await f.db.adminOperator.count({ where: { githubId: f.other } }), 0);
  assert.equal((await f.send("changes/apply", apply, session)).status, 200);
  const replay = await f.send("changes/apply", apply, session);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).replayed, true);
  assert.equal(await f.db.adminOperator.count({ where: { githubId: f.other } }), 1);
  process.env.ADMIN_OWNER_AUTH = "totp";
  assert.equal((await f.send("access", undefined, session)).status, 401);
  assert.equal(await f.sessions(), 0);
  const challenge = await f.send("session/begin", { githubId: f.owner });
  assert.equal(challenge.status, 200);
  const pending = await challenge.json();
  assert.deepEqual(Object.keys(pending), ["challenge"]);
  const verification = await f.send("session/verify", { challenge: pending.challenge, otp: f.otp() });
  assert.equal(verification.status, 200);
  const totp = (await verification.json()).session;
  const access = await f.send("access", undefined, totp);
  assert.equal((await access.json()).authentication, "totp");
  const revoke = { intent: { action: "operator_revoke", operatorId: f.other }, reasonCode: "offboarding" };
  const next = await f.send("changes/preview", revoke, totp);
  assert.equal(next.status, 200);
  const prepared = await next.json();
  assert.equal(prepared.confirmationMode, "totp");
  assert.equal((await f.send("changes/apply", { ...revoke, requestId: prepared.requestId, confirmed: true }, totp)).status, 400);
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.other } })).active, true);
  const second = await f.send("session/begin", { githubId: f.owner });
  assert.equal(second.status, 200);
  const waiting = (await second.json()).challenge;
  process.env.ADMIN_OWNER_AUTH = "github";
  assert.equal((await f.send("session/verify", { challenge: waiting, otp: f.otp() })).status, 401);
  assert.equal((await f.send("access", undefined, totp)).status, 401);
  assert.equal(await f.sessions(), 0);
});

it("rolls owner registration, session issuance and revocation back when required auditing fails", async t => {
  const f = await fixture(t);
  const blocked = f.db.$extends({ query: { adminAccessLog: { async create() {
    throw new Error("synthetic audit failure");
  } } } }) as unknown as PrismaClient;
  assert.deepEqual(await f.register("register", null, blocked), { status: "failed" });
  assert.equal(await f.db.adminOperator.count({ where: { githubId: f.owner } }), 0);
  assert.equal((await f.register("register", null)).status, "applied");
  assert.deepEqual(await f.register("activate", 0, blocked), { status: "failed" });
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.owner } })).active, false);
  assert.equal((await f.register("activate", 0)).status, "applied");
  const request = f.sendRequest("session/begin", { githubId: f.owner });
  assert.equal((await serveAdmin(request.clone(), blocked)).status, 503);
  assert.equal(await f.sessions(), 0);
  const accepted = await serveAdmin(request, f.db);
  assert.equal(accepted.status, 200);
  const { session } = await accepted.json();
  assert.deepEqual(await f.register("revoke", 1, blocked), { status: "failed" });
  assert.equal((await f.send("access", undefined, session)).status, 200);
  assert.equal(await f.sessions(), 1);
  assert.equal((await f.register("rotate", 1)).status, "applied");
  assert.equal(await f.sessions(), 0);
  assert.equal((await f.send("access", undefined, session)).status, 401);
  const expiring = await f.login();
  await f.db.adminSession.updateMany({ where: { operatorId: f.owner }, data: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal((await f.send("access", undefined, expiring)).status, 401);
  assert.equal(await f.sessions(), 0);
  const removable = await f.login();
  delete process.env.ADMIN_OWNER_AUTH;
  delete process.env.ADMIN_OWNER_GITHUB_ID;
  assert.equal((await f.send("access", undefined, removable)).status, 401);
  assert.equal(await f.sessions(), 0);
  process.env.ADMIN_OWNER_GITHUB_ID = String(f.owner);
  process.env.ADMIN_OWNER_AUTH = "github";
  assert.equal((await f.send("access", undefined, removable)).status, 401);
  assert.equal((await f.register("revoke", 2)).status, "applied");
});


it("fails closed instead of reading stale owner permissions while the operator row is being revoked", async t => {
  const f = await fixture(t);
  assert.equal((await f.register("register", null)).status, "applied");
  assert.equal((await f.register("activate", 0)).status, "applied");
  const session = await f.login();
  const gate = checkpoint();
  const revoking = f.peer.$transaction(async tx => {
    await tx.adminOperator.update({ where: { githubId: f.owner }, data: { active: false, revision: { increment: 1 } } });
    await gate.hook();
  });
  try {
    await gate.entered();
    assert.equal((await f.send("access", undefined, session)).status, 503);
  } finally {
    gate.release();
    await revoking;
  }
  assert.equal((await f.send("access", undefined, session)).status, 401);
  assert.equal(await f.sessions(), 0);
});
