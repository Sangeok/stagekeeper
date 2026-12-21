import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { firstOperatorTarget, runLocalFirstOperator } from "../../../src/server/admin/api";
import { serveAdmin } from "../../../src/server/admin/handler";
import { connections, testDatabaseUrl } from "./support";

const origin = "http://127.0.0.1:54738";
const prefix = "operator/rehearsal/";
const permissions = ["members.list", "members.read"];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
type Action = "register" | "activate" | "revoke";

async function fixture(t: TestContext) {
  const pool = connections(2);
  const [db, peer] = pool.all;
  const target = randomInt(2_100_000_000, 2_100_000_999);
  const other = 2_100_000_999;
  const pair = generateKeyPairSync("ed25519");
  const otpSecret = randomBytes(20);
  const nonces: string[] = [];
  let ownsFixture = false;
  const members: string[] = [];
  const previous = process.env;
  process.env = {
    ...previous, DATABASE_URL: testDatabaseUrl(), TEST_DATABASE_URL: testDatabaseUrl(),
    ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin, ADMIN_LOCAL_FIRST_OPERATOR_ID: String(target),
    ADMIN_LOCAL_OPERATOR_IDS: String(target), ADMIN_LOCAL_ACTIONS: "operator_register,operator_role",
    ADMIN_VERIFY_KEY: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_OTP_KEYS: "{}", NODE_ENV: "test",
  };
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  t.after(async () => {
    process.env = previous;
    try {
      if (!ownsFixture) return;
      await db.adminNonce.deleteMany({ where: { id: { in: nonces } } });
      await db.adminAccessLog.deleteMany({ where: { OR: [
        { requestId: { in: nonces } },
        { targetOperatorId: target, action: { startsWith: prefix } },
      ] } });
      await db.adminOperator.deleteMany({ where: { githubId: { in: [target, other] } } });
      await db.user.deleteMany({ where: { id: { in: members } } });
    } finally {
      await pool.disconnect();
    }
  });
  assert.ok(firstOperatorTarget(target), "first-operator fixture requires the dedicated local suite or CI database");
  assert.equal(await db.adminOperator.count(), 0, "first-operator fixture needs an empty isolated operator table");
  assert.equal(await db.adminSession.count(), 0, "first-operator fixture needs an empty isolated session table");
  ownsFixture = true;
  const request = (action: Action, revision: number | null) => ({
    action, operatorId: target, apply: { expectedRevision: revision, confirmation: [action, target, revision ?? "absent"].join(":") },
  });
  const apply = (action: Action, revision: number | null, client = db) => runLocalFirstOperator(client, request(action, revision));
  const preview = (action: Action) => runLocalFirstOperator(db, { action, operatorId: target });
  const audit = () => db.adminAccessLog.findMany({
    where: { targetOperatorId: target, action: { startsWith: prefix } },
    orderBy: [{ at: "asc" }, { requestId: "asc" }],
    select: { action: true, operatorId: true, before: true, after: true, affected: true },
  });
  const row = () => db.adminOperator.findUnique({ where: { githubId: target } });
  const member = async (githubId: number) => {
    const member = await db.user.create({ data: { githubId, login: "sample-" + randomUUID() } });
    members.push(member.id);
    return member;
  };
  const readyOtp = () => { process.env.ADMIN_OTP_KEYS = JSON.stringify({ [target]: otpSecret.toString("hex") }); };
  const otp = () => {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
    const mac = createHmac("sha1", otpSecret).update(counter).digest();
    return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
  };
  const send = (action: string, input?: unknown, session = "") => {
    const path = "/api/admin/v1/" + action;
    const method = action === "access" ? "GET" : "POST";
    const raw = method === "GET" ? "" : JSON.stringify(input ?? {});
    const time = String(Date.now());
    const nonce = randomUUID();
    nonces.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", "local", origin, method, path, time, nonce, hash(session), hash(raw),
    ].join("\n")), pair.privateKey).toString("base64url");
    const headers = { host: new URL(origin).host, "x-admin-time": time, "x-admin-nonce": nonce,
      "x-admin-proof": proof, "x-admin-session": session };
    return serveAdmin(new Request(origin + path, { method, body: method === "GET" ? undefined : raw, headers }), db);
  };
  return { db, peer, target, other, request, apply, preview, audit, row, member, readyOtp, otp, send };
}

it("rehearses inactive enrollment, OTP-gated two-read login, emergency revocation and permanent denial of reuse", async t => {
  const f = await fixture(t);
  assert.equal((await f.send("session/begin", { githubId: f.target })).status, 403);
  assert.deepEqual(await f.preview("register"), { status: "ready", state: "absent", revision: null, sessions: 0 });
  assert.equal(await f.row(), null);
  assert.deepEqual(await f.audit(), []);
  assert.deepEqual(await f.apply("register", null), { status: "applied", state: "inactive", revision: 0, sessions: 0 });
  const registered = await f.row();
  assert.deepEqual(registered && { active: registered.active, permissions: registered.permissions, revision: registered.revision },
    { active: false, permissions, revision: 0 });
  assert.equal((await f.send("session/begin", { githubId: f.target })).status, 403);
  assert.deepEqual(await f.apply("activate", 0), { status: "denied" });
  assert.deepEqual(await f.row(), registered);
  assert.equal((await f.audit()).length, 1);

  f.readyOtp();
  assert.deepEqual(await f.preview("activate"), { status: "ready", state: "inactive", revision: 0, sessions: 0 });
  assert.deepEqual(await f.apply("activate", 0), { status: "applied", state: "active", revision: 1, sessions: 0 });
  const challenge = await f.send("session/begin", { githubId: f.target });
  assert.equal(challenge.status, 200);
  const pending = (await challenge.json()).challenge;
  assert.equal((await f.send("access", undefined, pending)).status, 401);
  const verification = await f.send("session/verify", { challenge: pending, otp: f.otp() });
  assert.equal(verification.status, 200);
  const session = (await verification.json()).session;
  const access = await f.send("access", undefined, session);
  assert.equal(access.status, 200);
  assert.deepEqual((await access.json()).permissions, permissions);
  const member = await f.member(-randomInt(1, 2_000_000_000));
  assert.equal((await f.send("members/search", { search: { by: "login", value: member.login } }, session)).status, 200);
  assert.equal((await f.send("members/detail", { memberRef: member.id, tab: "overview" }, session)).status, 200);
  assert.equal((await f.send("members/detail", { memberRef: member.id, tab: "projects" }, session)).status, 403);
  assert.equal((await f.send("metrics/analytics", {}, session)).status, 403);
  assert.equal((await f.send("settings/operators", { page: 1 }, session)).status, 403);
  assert.equal((await f.send("changes/preview", {
    intent: { action: "operator_role", operatorId: f.target, role: "admin" }, reasonCode: "duty_change",
  }, session)).status, 403);

  const second = await f.send("session/begin", { githubId: f.target });
  assert.equal(second.status, 200);
  const waiting = (await second.json()).challenge;
  await f.member(f.target);
  delete process.env.ADMIN_OTP_KEYS;
  assert.equal(await f.db.adminSession.count({ where: { operatorId: f.target } }), 2);
  assert.deepEqual(await f.apply("revoke", 1), { status: "applied", state: "revoked", revision: 2, sessions: 2 });
  assert.equal(await f.db.adminSession.count({ where: { operatorId: f.target } }), 0);
  assert.equal((await f.send("access", undefined, session)).status, 401);
  assert.equal((await f.send("session/verify", { challenge: waiting, otp: f.otp() })).status, 401);
  assert.equal((await f.send("session/begin", { githubId: f.target })).status, 403);
  f.readyOtp();
  assert.deepEqual(await f.apply("activate", 2), { status: "denied" });
  assert.deepEqual(await f.apply("revoke", 2), { status: "conflict" });
  assert.deepEqual((await f.audit()).map(({ action, operatorId, before, after, affected }) => ({
    action, operatorId, before, after, affected,
  })).sort((a, b) => a.action.localeCompare(b.action)), [
    { action: prefix + "activate", operatorId: null, before: "inactive", after: "active", affected: 0 },
    { action: prefix + "register", operatorId: null, before: "absent", after: "inactive", affected: 0 },
    { action: prefix + "revoke", operatorId: null, before: "active", after: "revoked", affected: 2 },
  ]);
});

it("rejects wrong scopes, members, existing operators, stale revisions and concurrent or repeated application", async t => {
  const f = await fixture(t);
  const correctUrl = process.env.DATABASE_URL!;
  const changedUrl = new URL(correctUrl);
  changedUrl.port = changedUrl.port === "65534" ? "65533" : "65534";
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL = changedUrl.href;
  assert.deepEqual(await f.apply("register", null), { status: "denied" });
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL = correctUrl;
  assert.deepEqual(await runLocalFirstOperator(f.db, { ...f.request("register", null), operatorId: f.other }), { status: "denied" });
  const member = await f.member(f.target);
  assert.deepEqual(await f.apply("register", null), { status: "denied" });
  await f.db.user.delete({ where: { id: member.id } });
  await f.db.adminOperator.create({ data: { githubId: f.other, active: false } });
  assert.deepEqual(await f.apply("register", null), { status: "conflict" });
  await f.db.adminOperator.delete({ where: { githubId: f.other } });
  assert.deepEqual(await f.apply("register", 0), { status: "conflict" });
  assert.deepEqual(await f.audit(), []);

  const results = await Promise.all([f.apply("register", null), f.apply("register", null, f.peer)]);
  assert.deepEqual(results.map(result => result.status).sort(), ["applied", "conflict"]);
  assert.deepEqual(await f.apply("register", null), { status: "conflict" });
  assert.deepEqual(await f.apply("activate", 1), { status: "conflict" });
  assert.equal((await f.audit()).length, 1);
  const registration = await f.db.adminAccessLog.findFirstOrThrow({ where: { targetOperatorId: f.target, action: prefix + "register" } });
  f.readyOtp();
  await f.db.adminAccessLog.update({ where: { requestId: registration.requestId }, data: { after: "active" } });
  assert.deepEqual(await f.apply("activate", 0), { status: "conflict" });
  assert.deepEqual(await f.apply("revoke", 0), { status: "conflict" });
  await f.db.adminAccessLog.update({ where: { requestId: registration.requestId }, data: { after: "inactive" } });
  await f.db.adminOperator.update({ where: { githubId: f.target }, data: { permissions: [...permissions, "operators.manage"] } });
  assert.deepEqual(await f.apply("activate", 0), { status: "conflict" });
  assert.deepEqual(await f.apply("revoke", 0), { status: "conflict" });
  await f.db.adminOperator.update({ where: { githubId: f.target }, data: { permissions } });
  assert.deepEqual(await f.apply("revoke", 0), { status: "applied", state: "revoked", revision: 1, sessions: 0 });
  f.readyOtp();
  assert.deepEqual(await f.apply("activate", 1), { status: "conflict" });
  assert.equal((await f.audit()).length, 2);
});

it("rolls back operator and session changes when the local audit cannot be stored", async t => {
  const f = await fixture(t);
  const blocked = f.db.$extends({ query: { adminAccessLog: {
    async create({ args, query }) {
      if (args.data.action.startsWith(prefix)) throw new Error("synthetic audit failure");
      return query(args);
    },
  } } }) as unknown as PrismaClient;
  assert.deepEqual(await f.apply("register", null, blocked), { status: "failed" });
  assert.equal(await f.row(), null);
  assert.deepEqual(await f.audit(), []);
  assert.equal((await f.apply("register", null)).status, "applied");
  f.readyOtp();
  const before = await f.row();
  assert.deepEqual(await f.apply("activate", 0, blocked), { status: "failed" });
  assert.deepEqual(await f.row(), before);
  assert.equal((await f.audit()).length, 1);
  assert.equal((await f.apply("activate", 0)).status, "applied");
  assert.equal((await f.send("session/begin", { githubId: f.target })).status, 200);
  const active = await f.row();
  assert.deepEqual(await f.apply("revoke", 1, blocked), { status: "failed" });
  assert.deepEqual(await f.row(), active);
  assert.equal(await f.db.adminSession.count({ where: { operatorId: f.target } }), 1);
  assert.equal((await f.audit()).length, 2);
});
