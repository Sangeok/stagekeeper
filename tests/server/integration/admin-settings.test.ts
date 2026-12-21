import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { serveAdmin } from "../../../src/server/admin/handler";
import { checkpoint, connections, testDatabaseUrl } from "./support";

const support = ["members.list", "members.read", "members.projects", "projects.read", "members.milestones", "pipelines.read"];
const admin = [
  ...support, "analytics.read", "pipelines.metrics", "billing.metrics", "members.billing", "operations.read",
  "audit.read", "members.history", "members.device.revoke", "members.sessions.end", "members.plan", "members.restrict",
  "members.restore", "operators.manage", "members.delete", "operations.notices", "operations.settings",
];
const actions = ["operator_register", "operator_role", "operator_revoke", "operator_session_end"];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const shift = (time: Date, milliseconds: number) => new Date(time.getTime() + milliseconds);
const signup = (operatorId: number, role = "support") => ({ intent: { action: "operator_register", operatorId, role }, reasonCode: "onboarding" });
const role = (operatorId: number, next: string) => ({ intent: { action: "operator_role", operatorId, role: next }, reasonCode: "duty_change" });
const revoke = (operatorId: number) => ({ intent: { action: "operator_revoke", operatorId }, reasonCode: "offboarding" });
const end = (operatorId: number, sessionRef: string) => ({ intent: { action: "operator_session_end", operatorId, sessionRef }, reasonCode: "security" });

function totp(key: Buffer, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function clock(db: PrismaClient) {
  const [row] = await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS "now"`;
  return row.now;
}

async function fixture(t: TestContext, actorPermissions = admin) {
  const pool = connections(3);
  const [db, parallel, probe] = pool.all;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const origin = "http://127.0.0.1:54738";
  const id = randomInt(1_850_000_000, 1_999_999_000);
  const peers = Array.from({ length: 30 }, (_, index) => id + index);
  try {
    assert.equal(await db.adminOperator.count({ where: { githubId: { in: peers } } }), 0);
  } catch (error) {
    await pool.disconnect();
    throw error;
  }
  const keys = new Map(peers.map(peer => [peer, randomBytes(20)]));
  const requestIds: string[] = [];
  const originalEnv = process.env;
  process.env = {
    ...originalEnv,
    DATABASE_URL: testDatabaseUrl(),
    ADMIN_REALM: "local",
    ADMIN_SERVICE_ORIGIN: origin,
    ADMIN_VERIFY_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_OTP_KEYS: JSON.stringify(Object.fromEntries([...keys].map(([peer, value]) => [peer, value.toString("hex")]))),
    ADMIN_LOCAL_OPERATOR_IDS: peers.join(","),
    ADMIN_LOCAL_ACTIONS: actions.join(","),
  };
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  t.after(async () => {
    process.env = originalEnv;
    try {
      await db.adminAccessLog.deleteMany({ where: { OR: [{ requestId: { in: requestIds } }, { operatorId: { in: peers } }] } });
      await db.adminChangeTicket.deleteMany({ where: { operatorId: { in: peers } } });
      await db.adminNonce.deleteMany({ where: { id: { in: requestIds } } });
      await db.adminOperator.deleteMany({ where: { githubId: { in: peers } } });
    } finally {
      await pool.disconnect();
    }
  });

  const now = await clock(db);
  async function operator(operatorId: number, permissions = support, active = true) {
    return db.adminOperator.create({ data: { githubId: operatorId, permissions, active } });
  }
  async function session(operatorId: number, timing: { touchedAt?: Date; expiresAt?: Date; verified?: boolean } = {}) {
    const token = randomBytes(32).toString("base64url");
    await db.adminSession.create({
      data: { digest: hash(token), operatorId, touchedAt: now, expiresAt: shift(now, 7_200_000), verified: true, ...timing },
    });
    return token;
  }
  await operator(id, actorPermissions);
  const token = await session(id);

  function request(operation: string, input?: unknown, loginToken = token, nonce = randomUUID()) {
    const path = "/api/admin/v1/" + operation;
    const method = operation === "access" ? "GET" : "POST";
    const time = String(Date.now());
    const body = method === "GET" ? "" : JSON.stringify(input ?? {});
    requestIds.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", "local", origin, method, path, time, nonce, hash(loginToken), hash(body),
    ].join("\n")), privateKey).toString("base64url");
    return new Request(origin + path, {
      method, ...(method === "POST" ? { body } : {}), headers: {
        host: new URL(origin).host, "x-admin-time": time, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": loginToken,
      },
    });
  }
  const send = (operation: string, input?: unknown, loginToken = token) => serveAdmin(request(operation, input, loginToken), db);
  const code = async (peer = id) => {
    const step = Math.floor((await clock(db)).getTime() / 30_000);
    const key = keys.get(peer)!;
    const current = totp(key, step);
    const previous = totp(key, step - 1);
    const wrong = ["000000", "000001", "000002"].find(value => current !== value && previous !== value)!;
    return { step, current, wrong };
  };
  const preview = (input: unknown, loginToken = token) => send("changes/preview", input, loginToken).then(ok);
  const prepared = (requestId: string) => db.adminChangeTicket.findUniqueOrThrow({ where: { id: requestId } });

  return { db, parallel, probe, id, peers, token, now, operator, session, request, send, code, preview, prepared, requestIds };
}

async function ok(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return response.json();
}

async function closed(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(await response.text(), "");
}

it("allows settings only on the matching synthetic local connection and independently checks management, audit and environment lists", async t => {
  const f = await fixture(t, [...admin, "unrecognized.permission"]);
  const [, auditor, manager, noKey, nonlocal] = f.peers;
  await f.operator(auditor, ["audit.read"]);
  await f.operator(manager, ["operators.manage"]);
  const auditorSession = await f.session(auditor);
  const managerSession = await f.session(manager);
  await f.operator(nonlocal, ["billing.metrics"]);
  const configured = JSON.parse(process.env.ADMIN_OTP_KEYS!);
  delete configured[noKey];
  process.env.ADMIN_OTP_KEYS = JSON.stringify(configured);
  process.env.ADMIN_LOCAL_OPERATOR_IDS = [f.id, manager, noKey, f.peers[5]].join(",");

  const access = await ok(await f.send("access"));
  const memberActions = ["members.history", "members.device.revoke", "members.sessions.end", "members.plan", "members.restrict", "members.restore"];
  assert.deepEqual(access.permissions, [
    ...support, "analytics.read", "pipelines.metrics", "billing.metrics", "members.billing", "operations.read",
    "audit.read", ...memberActions, "operators.manage", "members.delete", "operations.notices", "operations.settings",
  ]);
  assert.deepEqual((await ok(await f.send("access", undefined, auditorSession))).permissions, ["audit.read"]);
  await closed(await f.send("settings/operators", { page: 1 }, auditorSession), 403);
  await closed(await f.send("settings/audit", { page: 1, filter: "changes" }, managerSession), 403);
  await closed(await f.send("settings/operators", { page: 1, operatorId: f.id }), 400);
  await closed(await f.send("settings/audit", { page: 0, filter: "changes" }), 400);
  await closed(await f.send("settings/operators", { page: 1000001 }), 400);

  const operators = await ok(await f.send("settings/operators", { page: 1000000 }));
  assert.deepEqual(Object.keys(operators).sort(), [
    "asOf", "assignableRoles", "availableActions", "candidates", "currentOperatorId", "operators", "page", "pageSize", "total", "version",
  ]);
  assert.deepEqual(operators.availableActions, actions);
  assert.deepEqual(operators.assignableRoles, ["support", "analyst", "billing", "billing_support", "operations", "auditor", "account_manager", "admin"]);
  assert.deepEqual(operators.candidates, [f.peers[5]]);
  assert.equal(operators.currentOperatorId, f.id);
  assert.equal(operators.page, Math.ceil(operators.total / 20));
  await closed(await f.send("changes/preview", signup(noKey)), 403);
  await closed(await f.send("changes/preview", revoke(nonlocal)), 403);
  await closed(await f.send("changes/preview", signup(f.peers[5]), managerSession), 403);

  for (const flags of [undefined, "", "operator_register,operator_register", "operator_register,member_plan", "*"]) {
    if (flags === undefined) delete process.env.ADMIN_LOCAL_ACTIONS;
    else process.env.ADMIN_LOCAL_ACTIONS = flags;
    assert.deepEqual((await ok(await f.send("settings/operators", { page: 1 }))).availableActions, []);
    await closed(await f.send("changes/preview", signup(f.peers[5])), 403);
  }
  process.env.ADMIN_LOCAL_ACTIONS = "operator_register";
  process.env.ADMIN_LOCAL_OPERATOR_IDS = [f.id, f.peers[5], f.id].join(",");
  assert.deepEqual((await ok(await f.send("settings/operators", { page: 1 }))).candidates, []);
  await closed(await f.send("changes/preview", signup(f.peers[5])), 403);

  const database = process.env.DATABASE_URL!;
  const alternateName = new URL(database).pathname === "/stagekeeper_test_members" ? "stagekeeper_test_suite" : "stagekeeper_test_members";
  for (const invalid of [
    database.replace(/\/stagekeeper_test_[a-z_]+$/, "/stagekeeper_test_unrecognized"),
    database.replace(/\/stagekeeper_test_[a-z_]+$/, "/" + alternateName),
    database.replace(/:\d+\//, ":65534/"),
    database + "?application_name=unexpected",
  ]) {
    process.env.DATABASE_URL = invalid;
    await closed(await f.send("settings/operators", { page: 1 }), 403);
    assert.deepEqual((await ok(await f.send("access"))).permissions, access.permissions.filter(
      (permission: string) => permission !== "operators.manage" && permission !== "audit.read"
        && permission !== "members.delete" && permission !== "operations.notices" && permission !== "operations.settings"
        && !memberActions.includes(permission),
    ));
  }
  process.env.DATABASE_URL = database;
  process.env.VERCEL = "1";
  await closed(await f.send("settings/audit", { page: 1, filter: "changes" }), 403);
  delete process.env.VERCEL;
  process.env.VERCEL_ENV = "local";
  await closed(await f.send("settings/operators", { page: 1 }), 403);

  const unsigned = new Request("http://127.0.0.1:54738/api/admin/v1/settings/operators", {
    method: "POST", body: "{\"page\":1}",
  });
  await closed(await serveAdmin(unsigned, f.db), 403);
  await closed(await f.send("changes/unknown", {}), 404);
});

it("binds each preview to its session and intent, records one application, and recovers its result after the switch and expiry", async t => {
  const f = await fixture(t);
  const [, target, other] = f.peers;
  await f.operator(other, ["operators.manage"]);
  const otherToken = await f.session(other);
  const alternate = await f.session(f.id);
  const input = signup(target);
  const first = await f.preview(input);
  const second = await f.preview(input);
  const previewFields = ["action", "asOf", "expiresAt", "impact", "otpReadyAt", "reasonCode", "requestId", "version"];
  assert.deepEqual(Object.keys(first).sort(), previewFields);
  assert.match(first.requestId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(Date.parse(first.expiresAt) - Date.parse(first.asOf), 300_000);
  assert.equal(first.otpReadyAt, first.asOf);
  assert.deepEqual(first.impact, { kind: "operator", operatorId: target, before: "absent", after: "support", affected: 0 });
  assert.equal(await f.db.adminOperator.count({ where: { githubId: target } }), 0);
  const firstTicket = await f.prepared(first.requestId);
  const secondTicket = await f.prepared(second.requestId);
  assert.equal(firstTicket.intentProof === secondTicket.intentProof, false);
  assert.equal(firstTicket.stateProof === secondTicket.stateProof, false);
  assert.equal(firstTicket.sessionProof === hash(f.token), false);

  const { current, wrong, step } = await f.code();
  const body = { ...input, requestId: first.requestId, confirmed: true, otp: current };
  await closed(await f.send("changes/status", { requestId: first.requestId }, alternate), 404);
  await closed(await f.send("changes/status", { requestId: first.requestId }, otherToken), 404);
  await closed(await f.send("changes/apply", body, otherToken), 404);
  await closed(await f.send("changes/apply", { ...body, intent: signup(f.peers[10]).intent }), 409);
  await closed(await f.send("changes/apply", { ...body, confirmed: false }), 400);
  await closed(await f.send("changes/apply", { ...body, scope: "all" }), 400);
  const pending = await ok(await f.send("changes/status", { requestId: first.requestId }));
  assert.deepEqual([pending.state, pending.appliedAt, pending.affected], ["prepared", null, null]);

  const request = f.request("changes/apply", body);
  const originalNonce = request.clone();
  const applied = await ok(await serveAdmin(request, f.db));
  assert.deepEqual(Object.keys(applied).sort(), ["action", "affected", "appliedAt", "asOf", "replayed", "requestId", "state", "version"]);
  assert.deepEqual([applied.state, applied.appliedAt, applied.affected, applied.replayed], ["applied", applied.asOf, 0, false]);
  await closed(await serveAdmin(originalNonce, f.db), 403);
  const replay = await ok(await f.send("changes/apply", { ...body, otp: wrong }));
  assert.deepEqual([replay.state, replay.appliedAt, replay.affected, replay.replayed], ["applied", applied.appliedAt, 0, true]);
  assert.deepEqual(await f.db.adminOperator.findUnique({
    where: { githubId: target }, select: { active: true, revision: true, permissions: true },
  }), { active: true, revision: 1, permissions: support });
  const savedActor = await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.id } });
  assert.deepEqual([savedActor.lastStep, savedActor.failures], [step, 0]);
  const audit = await f.db.adminAccessLog.findMany({ where: { changeTicketId: first.requestId, status: 200 } });
  assert.deepEqual(audit.map(row => row.replayed).sort(), [false, true]);
  for (const privateValue of [f.token, hash(f.token), current, wrong, firstTicket.intentProof, firstTicket.stateProof]) {
    assert.equal([applied, replay, pending].some(result => Object.values(result).includes(privateValue)), false);
  }

  await f.db.adminChangeTicket.update({ where: { id: first.requestId }, data: { expiresAt: shift(f.now, -1) } });
  delete process.env.ADMIN_LOCAL_ACTIONS;
  await closed(await f.send("changes/apply", body), 403);
  const restored = await ok(await f.send("changes/status", { requestId: first.requestId }));
  assert.deepEqual([restored.state, restored.appliedAt, restored.affected], ["applied", applied.appliedAt, 0]);
});

it("counts login and change OTP failures together and rejects a previously consumed login code", async t => {
  const f = await fixture(t);
  const [, candidate] = f.peers;
  const { current, wrong, step } = await f.code();
  const begin = () => f.send("session/begin", { githubId: f.id }, "");
  const pending = await ok(await begin());
  const verified = await ok(await f.send("session/verify", { challenge: pending.challenge, otp: current }, ""));
  const token: string = verified.session;
  const input = signup(candidate);
  const preview = await f.preview(input, token);
  assert.equal(Date.parse(preview.otpReadyAt), Math.max(Date.parse(preview.asOf), (step + 1) * 30_000));
  const body = { ...input, requestId: preview.requestId, confirmed: true };
  await closed(await f.send("changes/apply", { ...body, otp: current }, token), 422);

  const failedLogin = await ok(await begin());
  await closed(await f.send("session/verify", { challenge: failedLogin.challenge, otp: wrong }, ""), 401);
  await closed(await f.send("changes/apply", { ...body, otp: wrong }, token), 422);
  await closed(await f.send("changes/apply", { ...body, otp: wrong }, token), 422);
  const lastLogin = await ok(await begin());
  await closed(await f.send("session/verify", { challenge: lastLogin.challenge, otp: wrong }, ""), 429);
  await closed(await f.send("changes/apply", { ...body, otp: wrong }, token), 429);
  await closed(await begin(), 429);

  const actor = await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.id } });
  assert.equal(actor.lastStep, step);
  assert.equal(actor.failures, 0);
  assert(actor.retryAt);
  assert(actor.retryAt.getTime() >= f.now.getTime() + 300_000);
  assert.equal((await f.prepared(preview.requestId)).state, "prepared");
  assert.equal(await f.db.adminOperator.count({ where: { githubId: candidate } }), 0);
  const audit = await f.db.adminAccessLog.findMany({
    where: { operatorId: f.id, action: { in: ["changes/apply", "session/verify"] } }, select: { action: true, status: true },
    orderBy: [{ status: "asc" }, { action: "asc" }],
  });
  assert.deepEqual(audit, [
    { action: "session/verify", status: 200 }, { action: "session/verify", status: 401 },
    { action: "changes/apply", status: 422 }, { action: "changes/apply", status: 422 }, { action: "changes/apply", status: 422 },
    { action: "changes/apply", status: 429 }, { action: "session/verify", status: 429 },
  ]);
});

it("expires unfinished tickets and detects intervening role changes even when the same role returns", async t => {
  const f = await fixture(t);
  const [, target, secondManager, thirdManager, expiresTarget] = f.peers;
  await f.operator(target);
  await f.operator(secondManager, admin);
  await f.operator(thirdManager, admin);
  const secondToken = await f.session(secondManager);
  const thirdToken = await f.session(thirdManager);
  const original = role(target, "billing");
  const stale = await f.preview(original);
  assert.equal(stale.impact.affected, 0);
  const previousSession = await f.session(target);
  const signIn = await ok(await f.send("session/begin", { githubId: target }, ""));
  const expiresIntent = signup(expiresTarget);
  const expires = await f.preview(expiresIntent);
  await f.db.adminChangeTicket.update({ where: { id: expires.requestId }, data: { expiresAt: shift(f.now, -1) } });
  const originalCode = await f.code();

  const switched = role(target, "operations");
  const changed = await f.preview(switched, secondToken);
  await ok(await f.send("changes/apply", { ...switched, requestId: changed.requestId, confirmed: true, otp: (await f.code(secondManager)).current }, secondToken));
  await closed(await f.send("access", undefined, previousSession), 401);
  await closed(await f.send("session/verify", { challenge: signIn.challenge, otp: (await f.code(target)).current }, ""), 401);
  const restored = role(target, "support");
  const back = await f.preview(restored, thirdToken);
  await ok(await f.send("changes/apply", { ...restored, requestId: back.requestId, confirmed: true, otp: (await f.code(thirdManager)).current }, thirdToken));

  await closed(await f.send("changes/apply", {
    ...original, requestId: stale.requestId, confirmed: true, otp: originalCode.current,
  }), 409);
  await closed(await f.send("changes/apply", {
    ...expiresIntent, requestId: expires.requestId, confirmed: true, otp: originalCode.current,
  }), 410);
  const readState = async (requestId: string) => ok(await f.send("changes/status", { requestId }));
  for (const [ticket, state] of [[stale, "conflict"], [expires, "expired"]]) {
    const status = await readState(ticket.requestId);
    assert.deepEqual([status.state, status.appliedAt, status.affected], [state, null, null]);
  }
  const unchanged = await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.id } });
  assert.deepEqual([unchanged.lastStep, unchanged.failures], [-1, 0]);
  assert.equal(await f.db.adminOperator.count({ where: { githubId: expiresTarget } }), 0);
  const targetState = await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: target } });
  assert.deepEqual([targetState.revision, targetState.permissions], [2, support]);
});

it("counts and limits verified sessions and ends one scoped session without touching the others", async t => {
  const f = await fixture(t);
  const [, target, otherManager] = f.peers;
  await f.operator(target);
  await f.operator(otherManager, admin);
  const otherToken = await f.session(otherManager);
  const mine = await f.session(f.id);
  const old = shift(f.now, -120_000);
  const targetTokens = await Promise.all(Array.from({ length: 12 }, () => f.session(target, { touchedAt: old })));
  const existingOwned = new Set(targetTokens.map(hash));
  await f.session(target, { verified: false });
  await f.session(target, { expiresAt: shift(f.now, -1) });
  await f.session(target, { touchedAt: shift(f.now, -1_900_000) });

  const list = async (token = f.token) => (await ok(await f.send("settings/operators", { page: 1 }, token))).operators;
  const rows = await list();
  const own = rows.find((row: { operatorId: number }) => row.operatorId === f.id);
  const selected = rows.find((row: { operatorId: number }) => row.operatorId === target);
  assert.deepEqual(Object.keys(selected).sort(), ["active", "credentialReady", "manageable", "operatorId", "role", "sessionCount", "sessions"]);
  assert.equal(selected.sessionCount, 12);
  assert.equal(selected.sessions.length, 10);
  const refs = selected.sessions.map((session: { sessionRef: string }) => session.sessionRef);
  assert.deepEqual(refs, refs.toSorted());
  assert.equal(new Set(refs).size, 10);
  assert(refs.every((ref: string) => /^[a-f0-9]{32}$/.test(ref)));
  const current = own.sessions.find((session: { current: boolean }) => session.current);
  const selfOther = own.sessions.find((session: { current: boolean }) => !session.current);
  await closed(await f.send("changes/preview", end(f.id, current.sessionRef)), 403);
  await closed(await f.send("changes/preview", revoke(f.id)), 403);
  assert.equal((await f.preview(end(f.id, selfOther.sessionRef))).impact.affected, 1);
  await closed(await f.send("changes/preview", end(target, refs[0]), otherToken), 404);
  await closed(await f.send("access", undefined, refs[0]), 401);

  const choice = end(target, refs[0]);
  const preview = await f.preview(choice);
  assert.deepEqual(preview.impact, { kind: "operator", operatorId: target, before: "active", after: "ended", affected: 1 });
  await ok(await f.send("changes/apply", { ...choice, requestId: preview.requestId, confirmed: true, otp: (await f.code()).current }));
  const changed = await f.db.adminSession.findMany({
    where: { operatorId: target, digest: { in: [...existingOwned] } }, select: { digest: true, touchedAt: true },
  });
  assert.equal(changed.length, 11);
  assert.equal(changed.every(row => row.touchedAt.getTime() === old.getTime()), true);
  const retained = new Set(changed.map(row => row.digest));
  const ended = targetTokens.find(token => !retained.has(hash(token)));
  assert(ended);
  await closed(await f.send("access", undefined, ended), 401);
  await ok(await f.send("access", undefined, mine));
});

async function waitingForOperatorLock(db: PrismaClient) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const [row] = await db.$queryRaw<{ waiting: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
          AND objid::bigint = (hashtext('stagekeeper.admin.operators')::bigint & 4294967295)
      ) AS waiting
    `;
    if (row.waiting) return;
    await delay(10);
  }
  assert.fail("second request did not wait on the operator advisory lock");
}

async function race(f: Awaited<ReturnType<typeof fixture>>, requestA: Request, requestB: Request) {
  const gate = checkpoint(4000);
  const first = f.db.$extends({
    query: { adminNonce: { async createMany({ args, query }) {
      await gate.hook();
      return query(args);
    } } },
  }) as unknown as PrismaClient;
  const a = serveAdmin(requestA, first);
  let b: Promise<Response> | undefined;
  try {
    await gate.entered();
    b = serveAdmin(requestB, f.parallel);
    await waitingForOperatorLock(f.probe);
  } finally {
    gate.release();
    await Promise.all([a, b]);
  }
  assert(b);
  return [await a, await b];
}

it("commits an identical simultaneous business request once across two signed nonces", async t => {
  const f = await fixture(t);
  const [, target] = f.peers;
  const input = signup(target);
  const preview = await f.preview(input);
  const body = { ...input, requestId: preview.requestId, confirmed: true, otp: (await f.code()).current };
  const [first, second] = await race(f, f.request("changes/apply", body), f.request("changes/apply", body));
  const a = await ok(first);
  const b = await ok(second);
  assert.deepEqual([a.replayed, b.replayed, b.appliedAt], [false, true, a.appliedAt]);
  assert.equal(await f.db.adminOperator.count({ where: { githubId: target, revision: 1 } }), 1);
  assert.equal(await f.db.adminAccessLog.count({ where: { changeTicketId: preview.requestId, status: 200 } }), 2);
});

it("orders reciprocal administrator revocations so one administrator and their session remain", async t => {
  const f = await fixture(t);
  const [, secondManager] = f.peers;
  await f.operator(secondManager, admin);
  const otherToken = await f.session(secondManager);
  const first = revoke(secondManager);
  const second = revoke(f.id);
  const firstPreview = await f.preview(first);
  const secondPreview = await f.preview(second, otherToken);
  const firstBody = { ...first, requestId: firstPreview.requestId, confirmed: true, otp: (await f.code()).current };
  const secondBody = { ...second, requestId: secondPreview.requestId, confirmed: true, otp: (await f.code(secondManager)).current };
  const [applied, denied] = await race(f, f.request("changes/apply", firstBody), f.request("changes/apply", secondBody, otherToken));
  assert.equal((await ok(applied)).affected, 1);
  await closed(denied, 401);
  assert.equal((await f.prepared(secondPreview.requestId)).state, "prepared");
  await closed(await f.send("changes/status", { requestId: secondPreview.requestId }, otherToken), 401);
  await closed(await f.send("changes/preview", revoke(f.id)), 403);
  const operators = await f.db.adminOperator.findMany({ where: { githubId: { in: [f.id, secondManager] } }, orderBy: { githubId: "asc" } });
  assert.deepEqual(operators.map(operator => [operator.active, operator.revision]), [[true, 0], [false, 1]]);
  assert.equal(await f.db.adminSession.count({ where: { operatorId: secondManager } }), 0);
  await ok(await f.send("access"));
});

it("rolls back target, pending login, ticket and OTP when PostgreSQL rejects the audit insert", async t => {
  const f = await fixture(t);
  const [, target] = f.peers;
  await f.operator(target);
  const targetSession = await f.session(target);
  const pending = await ok(await f.send("session/begin", { githubId: target }, ""));
  const keys = JSON.parse(process.env.ADMIN_OTP_KEYS!);
  delete keys[target];
  process.env.ADMIN_OTP_KEYS = JSON.stringify(keys);
  await closed(await f.send("changes/preview", role(target, "operations")), 403);
  const intent = revoke(target);
  const preview = await f.preview(intent);
  const otp = (await f.code()).current;
  const body = { ...intent, requestId: preview.requestId, confirmed: true, otp };
  const nonce = randomUUID();
  const functionName = "abort_admin_audit_" + f.id;
  await f.db.$executeRawUnsafe(`
    CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'test audit insert rejected';
    END;
    $$
  `);
  try {
    await f.db.$executeRawUnsafe(`
      CREATE TRIGGER ${functionName} BEFORE INSERT ON "AdminAccessLog"
      FOR EACH ROW WHEN (NEW.action = 'changes/apply' AND NEW."operatorId" = ${f.id})
      EXECUTE FUNCTION ${functionName}()
    `);
    await closed(await serveAdmin(f.request("changes/apply", body, f.token, nonce), f.db), 503);
    const [ticket, actor, candidate, sessionCount, nonceCount, logCount] = await Promise.all([
      f.prepared(preview.requestId), f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.id } }),
      f.db.adminOperator.findUniqueOrThrow({ where: { githubId: target } }),
      f.db.adminSession.count({ where: { digest: { in: [hash(targetSession), hash(pending.challenge)] } } }),
      f.db.adminNonce.count({ where: { id: nonce } }), f.db.adminAccessLog.count({ where: { requestId: nonce } }),
    ]);
    assert.deepEqual([ticket.state, actor.lastStep, candidate.active, candidate.revision, sessionCount, nonceCount, logCount],
      ["prepared", -1, true, 0, 2, 0, 0]);
    assert.equal((await ok(await f.send("changes/status", { requestId: preview.requestId }))).state, "prepared");
  } finally {
    await f.db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${functionName} ON "AdminAccessLog"`);
    await f.db.$executeRawUnsafe(`DROP FUNCTION ${functionName}()`);
  }

  const applied = await ok(await f.send("changes/apply", body));
  assert.deepEqual([applied.state, applied.affected], ["applied", 1]);
  assert.equal(await f.db.adminSession.count({ where: { operatorId: target } }), 0);
  const staff = await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: target } });
  assert.deepEqual([staff.active, staff.revision], [false, 1]);
  await f.db.adminOperator.update({ where: { githubId: f.id }, data: { permissions: ["audit.read"] } });
  await closed(await f.send("changes/status", { requestId: preview.requestId }), 403);
  assert.deepEqual((await ok(await f.send("access"))).permissions, ["audit.read"]);
});

it("filters 90-day audit rows and returns only allowlisted summaries without private references", async t => {
  const f = await fixture(t);
  const [, target] = f.peers;
  const when = shift(f.now, -1000);
  const secret = randomUUID();
  const allowedReason = "execution_support";
  const rows = [
    { action: "members/runs", status: 200, reason: allowedReason, subject: secret, at: when },
    { action: "members/billing", status: 200, reason: secret, subject: secret, at: when },
    { action: "members/milestones", status: 200, reason: "connection_support", at: shift(f.now, -91 * 86_400_000) },
    { action: "members/history", status: 403, reason: secret, at: when },
    { action: "access", status: 200, at: when },
    { action: secret, status: 403, reason: secret, subject: secret, at: when },
    { action: "changes/apply", status: 422, changeAction: secret, reason: secret, targetKind: secret, before: secret, after: secret, at: when },
  ];
  await f.db.adminAccessLog.createMany({ data: rows.map(row => ({ ...row, requestId: randomUUID(), operatorId: f.id })) });
  const input = signup(target);
  const preview = await f.preview(input);
  const { current, wrong } = await f.code();
  const body = { ...input, requestId: preview.requestId, confirmed: true };
  await closed(await f.send("changes/apply", { ...body, otp: wrong }), 422);
  await ok(await f.send("changes/apply", { ...body, otp: current }));
  await ok(await f.send("changes/apply", { ...body, otp: wrong }));
  await ok(await f.send("changes/status", { requestId: preview.requestId }));

  const audit = (filter: string) => f.send("settings/audit", { page: 1, filter }).then(ok);
  const sensitive = await audit("sensitive");
  const owned = (result: { entries: Array<{ operatorId: number }> }) => result.entries.filter(entry => entry.operatorId === f.id);
  assert.deepEqual(owned(sensitive).map(entry => Object.keys(entry).sort()), Array.from({ length: 3 }, () => [
    "action", "affected", "after", "at", "before", "operation", "operatorId", "reasonCode", "replayed", "status", "targetKind", "targetOperatorId",
  ]));
  const serialized = JSON.stringify(owned(sensitive));
  assert.equal(serialized.includes(secret), false);
  assert.deepEqual(owned(sensitive).map(entry => (entry as { operation?: string }).operation).sort(), ["billing", "history", "pipeline"]);
  const byOperation = Object.fromEntries(owned(sensitive).map(entry => {
    const item = entry as { operation?: string; reasonCode?: string };
    return [item.operation, item.reasonCode];
  }));
  assert.deepEqual(byOperation, { billing: null, history: null, pipeline: allowedReason });

  const changes = await audit("changes");
  const visible = owned(changes) as Array<{ action?: string; reasonCode?: string; targetOperatorId?: number; replayed?: boolean; status?: number }>;
  assert.equal(visible.length, 4);
  const applied = visible.filter(entry => entry.action === "operator_register" && entry.status === 200);
  assert.deepEqual(applied.map(entry => [entry.reasonCode, entry.targetOperatorId, entry.replayed]).sort(),
    [["onboarding", target, false], ["onboarding", target, true]]);
  assert.equal(JSON.stringify(visible).includes(secret), false);
  assert.equal(JSON.stringify(visible).includes(preview.requestId), false);
  const denied = await audit("denied");
  assert.equal(owned(denied).length, 4);
  assert(owned(denied).every(entry => Number((entry as { status?: number }).status) >= 400));
  assert.equal(JSON.stringify(denied).includes(secret), false);
});
