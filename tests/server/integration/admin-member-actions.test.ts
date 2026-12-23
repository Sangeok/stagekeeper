import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Prisma, PrismaClient } from "../../../src/generated/prisma/client";
import { serveAdmin } from "../../../src/server/admin/handler";
import { reconcileBillingEvidence } from "../../../src/server/billing/api.server";
import { deleteAccountIn } from "../../../src/server/account/api";
import { checkpoint, connections, seedPipelineVersion, testDatabaseUrl } from "./support";

const base = ["members.list", "members.read"];
const devicePermission = "members.device.revoke";
const sessionsPermission = "members.sessions.end";
const planPermission = "members.plan";
const historyPermission = "members.history";
const actions = ["member_device_revoke", "member_sessions_end", "member_plan_change"];
const emptyProof = '{"subscriptions":[],"orders":[],"payments":[],"refunds":[]}';
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const plus = (time: Date, ms: number) => new Date(time.getTime() + ms);
const deviceIntent = (memberRef: string, deviceRef: string) =>
  ({ intent: { action: "member_device_revoke", memberRef, deviceRef }, reasonCode: "connection_support" });
const endIntent = (memberRef: string) => ({ intent: { action: "member_sessions_end", memberRef }, reasonCode: "security" });
const planIntent = (memberRef: string, plan: string) => ({ intent: { action: "member_plan_change", memberRef, plan }, reasonCode: "plan_correction" });

async function dbClock(db: Pick<PrismaClient, "$queryRaw">) {
  const [row] = await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS "now"`;
  return row.now;
}

function code(secret: Buffer, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function fixture(t: TestContext, permissions = [...base, devicePermission, sessionsPermission, planPermission, historyPermission, "audit.read"]) {
  const pool = connections(3);
  const [db, parallel, probe] = pool.all;
  const actor = randomInt(1_720_000_000, 1_829_999_000);
  const ids = [actor, actor + 1, actor + 2];
  try {
    assert.equal(await db.adminOperator.count({ where: { githubId: { in: ids } } }), 0);
  } catch (error) {
    await pool.disconnect();
    throw error;
  }
  const owners: string[] = [];
  const receipts: string[] = [];
  const deletionHashes: string[] = [];
  const nonces: string[] = [];
  const originalEnv = process.env;
  const origin = "http://127.0.0.1:54738";
  const signing = generateKeyPairSync("ed25519");
  const key = randomBytes(20);
  process.env = {
    ...originalEnv, DATABASE_URL: testDatabaseUrl(), ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin,
    ADMIN_VERIFY_KEY: signing.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_OTP_KEYS: JSON.stringify(Object.fromEntries(ids.map(id => [id, key.toString("hex")]))),
    ADMIN_LOCAL_OPERATOR_IDS: ids.join(","), ADMIN_LOCAL_ACTIONS: actions.join(","),
  };
  delete process.env.ADMIN_LOCAL_MEMBER_REFS;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  t.after(async () => {
    process.env = originalEnv;
    try {
      await db.adminAccessLog.deleteMany({ where: { OR: [{ requestId: { in: nonces } }, { operatorId: { in: ids } }] } });
      await db.adminChangeTicket.deleteMany({ where: { operatorId: { in: ids } } });
      await db.adminNonce.deleteMany({ where: { id: { in: nonces } } });
      await db.adminOperator.deleteMany({ where: { githubId: { in: ids } } });
      await db.deviceConnectRequest.deleteMany({ where: { id: { in: receipts } } });
      await db.user.deleteMany({ where: { id: { in: owners } } });
      await db.accountDeletion.deleteMany({ where: { githubIdHash: { in: deletionHashes } } });
    } finally {
      await pool.disconnect();
    }
  });
  const now = await dbClock(db);
  await db.adminOperator.create({ data: { githubId: actor, active: true, permissions } });
  async function session(operatorId: number) {
    const token = randomBytes(32).toString("base64url");
    await db.adminSession.create({ data: {
      digest: hash(token), operatorId, verified: true, touchedAt: now, expiresAt: plus(now, 3_600_000),
    } });
    return token;
  }
  const token = await session(actor);
  async function operator(permissions: string[], id = ids[1]) {
    await db.adminOperator.create({ data: { githubId: id, active: true, permissions } });
    return session(id);
  }
  async function member(options: Partial<Prisma.UserCreateInput> = {}) {
    const id = randomUUID();
    const row = await db.user.create({ data: { login: id, githubId: -randomInt(1, 1_700_000_000), createdAt: plus(now, -72 * 3600000), ...options } });
    owners.push(row.id);
    return row;
  }
  async function credential(userId: string, data: Partial<Prisma.UserTokenUncheckedCreateInput> = {}) {
    return db.userToken.create({ data: { userId, label: randomUUID(), hash: hash(randomUUID()), deviceOs: "macos", createdAt: plus(now, -5000), ...data } });
  }
  async function pending(userId: string, data: Partial<Prisma.DeviceConnectRequestUncheckedCreateInput> = {}) {
    const result = await db.deviceConnectRequest.create({ data: {
      userId, code: randomUUID(), secretHash: hash(randomUUID()), deviceName: randomUUID(), deviceOs: "macos",
      clientKey: randomUUID(), state: "allowed", expiresAt: plus(now, 3_600_000), decidedAt: now, ...data,
    } });
    receipts.push(result.id);
    return result;
  }
  async function snapshot(userId: string, observedAt = now, digest = hash(emptyProof)) {
    return db.billingSnapshot.create({ data: { userId, observedAt, digest } });
  }
  async function projects(userId: string, count: number) {
    const names = Array.from({ length: count }, () => randomUUID());
    return Promise.all(names.map((name, index) => db.project.create({ data: {
      slug: name, name, repo: name, repoOwner: "synthetic", branch: "main", ownerUserId: userId,
      available: true, createdAt: plus(now, -6000 + index), lastSelectedAt: plus(now, -3000 + index),
    } })));
  }
  function members(...memberRefs: string[]) {
    process.env.ADMIN_LOCAL_MEMBER_REFS = memberRefs.join(",");
  }
  function request(operation: string, input?: unknown, session = token) {
    const path = "/api/admin/v1/" + operation;
    const method = operation === "access" ? "GET" : "POST";
    const body = method === "GET" ? "" : JSON.stringify(input ?? {});
    const time = String(Date.now());
    const nonce = randomUUID();
    nonces.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", "local", origin, method, path, time, nonce, hash(session), hash(body),
    ].join("\n")), signing.privateKey).toString("base64url");
    return new Request(origin + path, { method, ...(method === "POST" ? { body } : {}), headers: {
      host: new URL(origin).host, "x-admin-proof": proof, "x-admin-time": time, "x-admin-nonce": nonce, "x-admin-session": session,
    } });
  }
  const send = (op: string, body?: unknown, session = token) => serveAdmin(request(op, body, session), db);
  const readControls = (memberRef: string, page = 1, session = token) => send("members/controls", { memberRef, page }, session).then(ok);
  const preview = (input: unknown, session = token) => send("changes/preview", input, session).then(ok);
  async function otp() {
    const step = Math.floor((await dbClock(db)).getTime() / 30_000);
    const current = code(key, step);
    const old = code(key, step - 1);
    return { current, step, wrong: ["123456", "123457", "123458"].find(value => value !== current && value !== old)! };
  }
  const versions = (id: string) => db.user.findUniqueOrThrow({ where: { id }, select: { webSessionVersion: true, memberActionVersion: true } });
  function proofHash(githubId: number, secret: string) {
    const key = createHmac("sha256", secret).update("stagekeeper:account-deletion:v1").digest();
    const digest = createHmac("sha256", key).update(String(githubId)).digest("hex");
    deletionHashes.push(digest);
    return digest;
  }
  return {
    db, parallel, probe, actor, ids, token, now, member, members, operator, session, credential, pending, snapshot,
    projects, request, send, readControls, preview, otp, versions, proofHash,
  };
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

it("scopes action and history permissions, exposes only enabled controls and finds ambiguous devices across pages", async t => {
  const f = await fixture(t, [...base, devicePermission, sessionsPermission, planPermission, historyPermission, "audit.read", "operators.manage"]);
  const member = await f.member();
  const outside = await f.member();
  const granted = await f.operator([...base, devicePermission]);
  const stray = await f.operator([devicePermission, historyPermission], f.ids[2]);
  const first = await f.credential(member.id, { lastUsedAt: null, createdAt: plus(f.now, -6000) });
  await f.credential(member.id, { lastUsedAt: null, createdAt: first.createdAt });
  const ties = await Promise.all(Array.from({ length: 19 }, (_, index) =>
    f.credential(member.id, { lastUsedAt: plus(f.now, index) })));
  await f.credential(member.id, { revokedAt: f.now });
  await f.credential(member.id, { expiresAt: plus(f.now, -1) });
  await f.credential(member.id, { parentTokenId: first.id });
  await f.snapshot(member.id);
  f.members(member.id);

  const access = await ok(await f.send("access", undefined, granted));
  assert.deepEqual(access.permissions, [...base, devicePermission]);
  assert.deepEqual((await ok(await f.send("access", undefined, stray))).permissions, []);
  await closed(await f.send("members/controls", { memberRef: member.id, page: 1 }, stray), 403);
  await closed(await f.send("members/history", { memberRef: member.id, page: 1, reasonCode: "change_review" }, granted), 403);
  await closed(await f.send("members/controls", { memberRef: member.id, page: 1, action: "member_sessions_end" }), 400);
  await closed(await f.send("members/controls", { memberRef: "unknown-member", page: 1 }), 404);

  const data = await f.readControls(member.id, 1, granted);
  assert.deepEqual(Object.keys(data).sort(), ["asOf", "availableActions", "devices", "memberRef", "planEligibility", "version"]);
  assert.deepEqual(data.availableActions, ["member_device_revoke"]);
  assert.equal(data.planEligibility, null);
  assert.deepEqual([data.devices.page, data.devices.pageSize, data.devices.total, data.devices.entries.length], [1, 20, 21, 20]);
  assert.deepEqual(Object.keys(data.devices.entries[0]).sort(), ["ambiguous", "createdAt", "deviceRef", "lastUsedAt", "os"]);
  assert.equal(data.devices.entries.filter((row: { ambiguous: boolean }) => row.ambiguous).length, 1);
  const last = (await f.readControls(member.id, 1_000_000, granted)).devices;
  assert.deepEqual([last.page, last.entries.length, last.entries[0].ambiguous], [2, 1, true]);
  assert.equal(data.devices.entries.every((row: { deviceRef: string }) => /^[a-f0-9]{32}$/.test(row.deviceRef)), true);
  const wire = JSON.stringify(data);
  assert.equal([first, ...ties].some(row => [row.id, row.hash, row.label].some(value => wire.includes(value))), false);
  await closed(await f.send("changes/preview", deviceIntent(member.id, last.entries[0].deviceRef), granted), 409);
  await closed(await f.send("changes/preview", endIntent(member.id), granted), 403);

  const disabled = await f.readControls(outside.id);
  assert.deepEqual([disabled.availableActions, disabled.devices, disabled.planEligibility], [[], null, null]);
  process.env.ADMIN_LOCAL_ACTIONS = [...actions, "operator_register"].join(",");
  assert.deepEqual((await ok(await f.send("settings/operators", { page: 1 }))).availableActions, ["operator_register"]);
  for (const refs of [undefined, "", "*", member.id + "," + member.id, member.id + ",broken.ref"]) {
    if (refs === undefined) delete process.env.ADMIN_LOCAL_MEMBER_REFS;
    else process.env.ADMIN_LOCAL_MEMBER_REFS = refs;
    const result = await f.readControls(member.id);
    assert.deepEqual([result.availableActions, result.devices, result.planEligibility], [[], null, null]);
    await closed(await f.send("changes/preview", endIntent(member.id)), 403);
  }
});

it("revokes exactly the selected member device and its active runners, preserves other credentials and records replay", async t => {
  const f = await fixture(t);
  const user = await f.member();
  const other = await f.member();
  f.members(user.id, other.id);
  const device = await f.credential(user.id, { deviceOs: "windows" });
  const otherDevice = await f.credential(user.id);
  const otherMemberDevice = await f.credential(other.id, { deviceOs: "windows" });
  const runner = await f.credential(user.id, { parentTokenId: device.id, expiresAt: plus(f.now, 120_000) });
  const expiredRunner = await f.credential(user.id, { parentTokenId: device.id, expiresAt: plus(f.now, -5) });
  const retainedRunner = await f.credential(user.id, { parentTokenId: otherDevice.id });
  const pending = await f.pending(user.id);
  const [project] = await f.projects(user.id, 1);
  await f.db.agentRun.create({ data: { projectId: project.id, agent: "dev", stepId: "work", tokenId: device.id } });
  const alt = await f.session(f.actor);
  const ref = (await f.readControls(user.id)).devices.entries.find((row: { os: string }) => row.os === "windows").deviceRef;
  const wrongMember = deviceIntent(other.id, ref);
  await closed(await f.send("changes/preview", wrongMember), 404);
  await closed(await f.send("changes/preview", deviceIntent(user.id, ref), alt), 404);
  const input = deviceIntent(user.id, ref);
  const preview = await f.preview(input);
  assert.deepEqual(preview.impact, {
    kind: "member", memberRef: user.id, before: "active", after: "ended", affected: 1,
    deviceRef: ref, runners: 1, pending: 0, web: false, openRuns: 1,
  });
  await f.db.userToken.update({ where: { id: device.id }, data: { lastUsedAt: f.now } });
  const totp = await f.otp();
  const body = { ...input, requestId: preview.requestId, confirmed: true, otp: totp.current };
  await closed(await f.send("changes/apply", body, alt), 404);
  await closed(await f.send("changes/apply", { ...body, ...wrongMember }), 409);
  await closed(await f.send("changes/apply", { ...body, otp: totp.wrong }), 422);
  const expected = await ok(await f.send("changes/apply", body));
  const replay = await ok(await f.send("changes/apply", { ...body, otp: totp.wrong }));
  assert.deepEqual([expected.affected, replay.affected, replay.appliedAt, replay.replayed], [1, 1, expected.appliedAt, true]);
  assert.deepEqual(await f.versions(user.id), { webSessionVersion: 0, memberActionVersion: 1 });
  assert.deepEqual(await f.versions(other.id), { webSessionVersion: 0, memberActionVersion: 0 });
  const all = await f.db.userToken.findMany({
    where: { id: { in: [device.id, runner.id, expiredRunner.id, otherDevice.id, retainedRunner.id, otherMemberDevice.id] } },
    select: { id: true, revokedAt: true },
  });
  assert.equal(all.length, 6);
  assert.deepEqual(all.filter(row => row.revokedAt).map(row => row.id).sort(), [device.id, runner.id].sort());
  assert.equal((await f.db.deviceConnectRequest.findUniqueOrThrow({ where: { id: pending.id } })).state, "allowed");
  assert.equal(await f.db.agentRun.count({ where: { projectId: project.id, closedAt: null } }), 1);

  const stored = await f.db.adminChangeTicket.findUniqueOrThrow({ where: { id: preview.requestId } });
  assert.deepEqual([stored.targetMemberId, stored.targetOperatorId, stored.before, stored.after], [user.id, null, "active", "ended"]);
  assert.equal(Object.values(stored).some(value => value === ref || value === totp.current || value === device.id), false);
  await f.db.user.delete({ where: { id: user.id } });
  const detached = await f.db.adminChangeTicket.findUniqueOrThrow({ where: { id: preview.requestId } });
  assert.equal(detached.targetMemberId, null);
});

it("rejects a same-count credential replacement and a formerly distinct device that becomes ambiguous", async t => {
  const f = await fixture(t);
  const member = await f.member();
  f.members(member.id);
  const first = await f.credential(member.id);
  const second = await f.credential(member.id, { deviceOs: "windows" });
  const end = endIntent(member.id);
  const pending = await f.preview(end);
  assert.equal(pending.impact.affected, 2);
  await f.db.userToken.update({ where: { id: second.id }, data: { revokedAt: f.now } });
  const replacement = await f.credential(member.id, { deviceOs: "windows", createdAt: second.createdAt });
  await closed(await f.send("changes/apply", { ...end, requestId: pending.requestId, confirmed: true, otp: (await f.otp()).current }), 409);
  assert.equal((await ok(await f.send("changes/status", { requestId: pending.requestId }))).state, "conflict");

  const ref = (await f.readControls(member.id)).devices.entries.find((row: { os: string }) => row.os === "windows").deviceRef;
  const selected = deviceIntent(member.id, ref);
  const prepared = await f.preview(selected);
  await f.db.userToken.update({ where: { id: replacement.id }, data: { deviceOs: "macos", createdAt: first.createdAt } });
  const { devices } = await f.readControls(member.id);
  assert.equal(devices.entries.filter((row: { ambiguous: boolean }) => row.ambiguous).length, 2);
  await closed(await f.send("changes/apply", { ...selected, requestId: prepared.requestId, confirmed: true, otp: (await f.otp()).current }), 409);
  const actor = await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.actor } });
  assert.equal(actor.lastStep, -1);
  assert.deepEqual(await f.versions(member.id), { webSessionVersion: 0, memberActionVersion: 0 });
  assert.equal(await f.db.userToken.count({ where: { userId: member.id, revokedAt: null } }), 2);
});

it("ends web and available device, runner and receipt sessions while leaving other accounts and inactive rows alone", async t => {
  const f = await fixture(t);
  const user = await f.member();
  const other = await f.member();
  f.members(user.id, other.id);
  const one = await f.credential(user.id);
  const two = await f.credential(user.id, { deviceOs: "linux" });
  const child = await f.credential(user.id, { parentTokenId: one.id });
  const otherToken = await f.credential(other.id);
  const expired = await f.credential(user.id, { expiresAt: plus(f.now, -60_000) });
  const inactiveChild = await f.credential(user.id, { parentTokenId: expired.id });
  const approved = await f.pending(user.id);
  const expiredApproval = await f.pending(user.id, { expiresAt: plus(f.now, -1) });
  const unapproved = await f.pending(user.id, { userId: null, state: "pending", decidedAt: null });
  const received = await f.pending(user.id, { state: "received", tokenId: two.id });
  const otherApproval = await f.pending(other.id);
  const input = endIntent(user.id);
  const preview = await f.preview(input);
  assert.deepEqual(preview.impact, {
    kind: "member", memberRef: user.id, before: "active", after: "ended", affected: 2,
    deviceRef: null, runners: 1, pending: 1, web: true, openRuns: 0,
  });
  const applied = await ok(await f.send("changes/apply", {
    ...input, requestId: preview.requestId, confirmed: true, otp: (await f.otp()).current,
  }));
  assert.equal(applied.affected, 2);
  assert.deepEqual(await f.versions(user.id), { webSessionVersion: 1, memberActionVersion: 1 });
  assert.deepEqual(await f.versions(other.id), { webSessionVersion: 0, memberActionVersion: 0 });
  assert.equal(await f.db.userToken.count({
    where: { id: { in: [one.id, two.id, child.id] }, revokedAt: { not: null } },
  }), 3);
  assert.equal(await f.db.userToken.count({
    where: { id: { in: [otherToken.id, expired.id, inactiveChild.id] }, revokedAt: null },
  }), 3);
  const receipts = await f.db.deviceConnectRequest.findMany({
    where: { id: { in: [approved.id, expiredApproval.id, unapproved.id, received.id, otherApproval.id] } }, select: { id: true, state: true },
  });
  assert.deepEqual(Object.fromEntries(receipts.map(row => [row.id, row.state])), {
    [approved.id]: "denied", [expiredApproval.id]: "allowed", [unapproved.id]: "pending",
    [received.id]: "received", [otherApproval.id]: "allowed",
  });
  const noDevices = await f.preview(endIntent(user.id));
  assert.equal(noDevices.impact.affected, 0);
  assert.equal(noDevices.impact.web, true);
});

async function until(check: () => Promise<boolean>) {
  const timeout = Date.now() + 3800;
  while (Date.now() < timeout) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail("expected database state did not arrive");
}

async function holdUserThroughApply(
  f: Awaited<ReturnType<typeof fixture>>,
  userId: string,
  body: unknown,
  beforeRelease: () => Promise<void>,
  write?: (tx: Prisma.TransactionClient) => Promise<unknown>,
) {
  const gate = checkpoint(4500);
  let blocker = 0;
  const held = f.parallel.$transaction(async tx => {
    const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    blocker = connection.pid;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    if (write) await write(tx);
    await gate.hook();
  }, { timeout: 5000 });
  let applying: Promise<Response> | undefined;
  try {
    await gate.entered();
    applying = f.send("changes/apply", body);
    await until(async () => {
      const [row] = await f.probe.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE ${blocker}::int = ANY(pg_blocking_pids(pid))
        ) AS waiting
      `;
      return row.waiting;
    });
    await beforeRelease();
  } finally {
    gate.release();
    await Promise.all([held, applying]);
  }
  assert(applying);
  return applying;
}

it("rechecks receipts committed while waiting for the member row and expires a confirmation that waited past its deadline", async t => {
  const f = await fixture(t);
  const user = await f.member();
  f.members(user.id);
  const device = await f.credential(user.id);
  const receipt = await f.pending(user.id);
  const intent = endIntent(user.id);
  const preview = await f.preview(intent);
  assert.deepEqual([preview.impact.affected, preview.impact.pending], [1, 1]);
  const otp = (await f.otp()).current;
  const response = await holdUserThroughApply(f, user.id, { ...intent, requestId: preview.requestId, confirmed: true, otp }, async () => {}, async tx => {
    const newCredential = await tx.userToken.create({ data: { userId: user.id, label: "synthetic", hash: hash(randomUUID()) } });
    await tx.deviceConnectRequest.update({ where: { id: receipt.id }, data: { state: "received", tokenId: newCredential.id } });
  });
  await closed(response, 409);
  assert.equal((await f.db.userToken.findUniqueOrThrow({ where: { id: device.id } })).revokedAt, null);
  assert.equal((await f.db.deviceConnectRequest.findUniqueOrThrow({ where: { id: receipt.id } })).state, "received");

  const later = await f.preview(intent);
  const expiresAt = plus(await dbClock(f.db), 1100);
  await f.db.adminChangeTicket.update({ where: { id: later.requestId }, data: { expiresAt } });
  const expired = await holdUserThroughApply(f, user.id, { ...intent, requestId: later.requestId, confirmed: true, otp }, async () => {
    await until(async () => (await dbClock(f.probe)) >= expiresAt);
  });
  await closed(expired, 410);
  assert.equal((await ok(await f.send("changes/status", { requestId: later.requestId }))).state, "expired");
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.actor } })).lastStep, -1);
  assert.deepEqual(await f.versions(user.id), { webSessionVersion: 0, memberActionVersion: 0 });
});

it("blocks stale, missing, malformed or externally sourced evidence and accepts null as the only unmarked cancellation state", async t => {
  const f = await fixture(t);
  const manual = (data: Partial<Prisma.SubscriptionCreateWithoutUserInput> = {}) =>
    f.member({ subscription: { create: { plan: "pro", source: "manual", ...data } } });
  const eligible = await manual({ cancelAtPeriodEnd: null });
  const noSubscription = await f.member();
  const explicitFalse = await manual({ cancelAtPeriodEnd: false });
  const explicitTrue = await manual({ cancelAtPeriodEnd: true });
  const unknownPlan = await manual({ plan: "not-a-plan" });
  const unknownSource = await manual({ source: "unknown" });
  const polar = await manual({ source: "polar" });
  const providerFields = await Promise.all([
    manual({ polarSubscriptionId: randomUUID() }), manual({ polarStatus: "active" }), manual({ billingInterval: "month" }),
    manual({ currentPeriodEnd: f.now }), manual({ syncedAt: f.now }),
  ]);
  await Promise.all([eligible, noSubscription, explicitFalse, explicitTrue, unknownPlan, unknownSource, polar, ...providerFields].map(user => f.snapshot(user.id)));
  const missing = await manual();
  const stale = await manual();
  const future = await manual();
  const premature = await manual();
  const invalidDigest = await manual();
  const contract = await manual();
  await f.snapshot(stale.id, plus(f.now, -36 * 3600000 - 10_000));
  await f.snapshot(future.id, plus(f.now, 3_600_000));
  await f.snapshot(premature.id, plus(premature.createdAt, -1));
  await f.snapshot(invalidDigest.id, f.now, hash(randomUUID()));
  await f.snapshot(contract.id);
  await f.db.billingAgreement.create({ data: {
    key: hash(randomUUID()), userId: contract.id, plan: "pro", interval: "month", status: "active", amountCents: 1200,
    startedAt: contract.createdAt, periodEnd: plus(f.now, 3_600_000), cancelAtPeriodEnd: false,
  } });
  const blocked = [explicitFalse, explicitTrue, unknownPlan, unknownSource, polar, missing, stale, future, premature, invalidDigest, contract, ...providerFields];
  f.members(eligible.id, noSubscription.id, ...blocked.map(user => user.id));

  for (const user of blocked) {
    const controls = await f.readControls(user.id);
    assert.equal(controls.planEligibility, "blocked");
    assert.equal(Object.keys(controls).includes("billing"), false);
    await closed(await f.send("changes/preview", planIntent(user.id, "free")), 409);
  }
  assert.equal((await f.readControls(eligible.id)).planEligibility, "eligible");
  assert.equal((await f.readControls(noSubscription.id)).planEligibility, "eligible");
  assert.equal((await f.preview(planIntent(noSubscription.id, "pro"))).impact.before, "free");
  await closed(await f.send("changes/preview", planIntent(eligible.id, "pro")), 409);
  await closed(await f.send("changes/preview", planIntent(eligible.id, "unknown")), 400);
});

async function rejectAuditInsert(f: Awaited<ReturnType<typeof fixture>>, run: () => Promise<void>) {
  const name = "reject_member_change_audit_" + f.actor;
  await f.db.$executeRawUnsafe(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'test audit insert rejected';
    END;
  $$`);
  try {
    await f.db.$executeRawUnsafe(`CREATE TRIGGER ${name} BEFORE INSERT ON "AdminAccessLog"
      FOR EACH ROW WHEN (NEW.action = 'changes/apply' AND NEW."operatorId" = ${f.actor})
      EXECUTE FUNCTION ${name}()`);
    await run();
  } finally {
    await f.db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${name} ON "AdminAccessLog"`);
    await f.db.$executeRawUnsafe(`DROP FUNCTION ${name}()`);
  }
}

it("uses the producer's empty reconciliation and the existing project selection while preserving note and usage across plan changes", async t => {
  const f = await fixture(t);
  const note = randomUUID();
  const user = await f.member({
    subscription: { create: { plan: "pro", source: "manual", note } },
    usageWindowStartedAt: plus(f.now, -60_000), usageRunCount: 7,
  });
  f.members(user.id);
  const alternate = await f.operator([...base, planPermission]);
  process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER = "1";
  const observed = await reconcileBillingEvidence({
    organizationId: "synthetic-org",
    products: { pro: { month: "pro-month", year: "pro-year" }, max: { month: "max-month", year: "max-year" } },
    transport: async () => Response.json({ items: [], pagination: { max_page: 0, total_count: 0 } }),
  }, { userId: user.id, observedAt: f.now });
  assert.equal(observed, "applied");
  assert.equal((await f.readControls(user.id)).planEligibility, "eligible");

  const [first, second, third] = await f.projects(user.id, 3);
  const lower = planIntent(user.id, "free");
  const original = await f.preview(lower);
  assert.deepEqual(original.impact, {
    kind: "member", memberRef: user.id, before: "pro", after: "free", affected: 2, availableBefore: 3, availableAfter: 1, openRuns: 0,
  });
  await f.db.project.update({ where: { id: first.id }, data: { lastSelectedAt: f.now } });
  const otp = (await f.otp()).current;
  await closed(await f.send("changes/apply", { ...lower, requestId: original.requestId, confirmed: true, otp }), 409);
  const preview = await f.preview(lower);
  assert.deepEqual(preview.impact, original.impact);
  const body = { ...lower, requestId: preview.requestId, confirmed: true, otp };
  await rejectAuditInsert(f, async () => {
    await closed(await f.send("changes/apply", body), 503);
    const current = await f.db.subscription.findUniqueOrThrow({ where: { userId: user.id } });
    assert.equal(current.plan, "pro");
    assert.equal(await f.db.project.count({ where: { ownerUserId: user.id, available: true } }), 3);
    assert.equal(await f.db.projectAvailabilityEvent.count({ where: { ownerUserId: user.id } }), 0);
    assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.actor } })).lastStep, -1);
    assert.deepEqual(await f.versions(user.id), { webSessionVersion: 0, memberActionVersion: 0 });
    assert.equal((await ok(await f.send("changes/status", { requestId: preview.requestId }))).state, "prepared");
  });
  assert.equal((await ok(await f.send("changes/apply", body))).affected, 2);
  assert.deepEqual(await f.db.project.findMany({
    where: { ownerUserId: user.id, available: true }, select: { id: true },
  }), [{ id: first.id }]);
  const originalIds = [first.id, second.id, third.id].sort();
  assert.deepEqual((await f.db.project.findMany({
    where: { ownerUserId: user.id }, select: { id: true }, orderBy: { id: "asc" },
  })).map(row => row.id), originalIds);

  const raise = planIntent(user.id, "max");
  const next = await f.preview(raise, alternate);
  assert.deepEqual([next.impact.before, next.impact.after, next.impact.affected], ["free", "max", 0]);
  await ok(await f.send("changes/apply", { ...raise, requestId: next.requestId, confirmed: true, otp: (await f.otp()).current }, alternate));
  const saved = await f.db.user.findUniqueOrThrow({
    where: { id: user.id },
    select: {
      usageWindowStartedAt: true, usageRunCount: true, projectAvailabilityVersion: true,
      subscription: { select: { plan: true, note: true, source: true } },
    },
  });
  assert.deepEqual(saved, {
    usageWindowStartedAt: user.usageWindowStartedAt, usageRunCount: 7, projectAvailabilityVersion: 1,
    subscription: { plan: "max", note, source: "manual" },
  });
  assert.equal(await f.db.project.count({ where: { ownerUserId: user.id, available: true } }), 1);
  assert.deepEqual(await f.versions(user.id), { webSessionVersion: 0, memberActionVersion: 2 });

  const changingEvidence = await f.preview(planIntent(user.id, "pro"), alternate);
  await f.db.billingSnapshot.update({ where: { userId: user.id }, data: { observedAt: plus(f.now, 1) } });
  await closed(await f.send("changes/apply", {
    ...planIntent(user.id, "pro"), requestId: changingEvidence.requestId, confirmed: true, otp,
  }, alternate), 409);
});

it("restores a member's web version, pending receipt and credentials if the audit cannot commit", async t => {
  const f = await fixture(t);
  const user = await f.member();
  f.members(user.id);
  const device = await f.credential(user.id);
  const runner = await f.credential(user.id, { parentTokenId: device.id });
  const receipt = await f.pending(user.id);
  const input = endIntent(user.id);
  const preview = await f.preview(input);
  const body = { ...input, requestId: preview.requestId, confirmed: true, otp: (await f.otp()).current };
  await rejectAuditInsert(f, async () => {
    await closed(await f.send("changes/apply", body), 503);
    const expected = await f.db.userToken.findMany({ where: { id: { in: [device.id, runner.id] } }, select: { revokedAt: true } });
    assert.deepEqual(expected, [{ revokedAt: null }, { revokedAt: null }]);
    assert.equal((await f.db.deviceConnectRequest.findUniqueOrThrow({ where: { id: receipt.id } })).state, "allowed");
    assert.deepEqual(await f.versions(user.id), { webSessionVersion: 0, memberActionVersion: 0 });
    assert.equal((await ok(await f.send("changes/status", { requestId: preview.requestId }))).state, "prepared");
    assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.actor } })).lastStep, -1);
  });
  await ok(await f.send("changes/apply", body));
  assert.deepEqual(await f.versions(user.id), { webSessionVersion: 1, memberActionVersion: 1 });
});

it("shows only the selected member's 90-day apply attempts and keeps global audit identifiers private", async t => {
  const f = await fixture(t);
  const user = await f.member();
  const other = await f.member();
  f.members(user.id, other.id);
  const second = await f.operator([...base, sessionsPermission]);
  const auditor = await f.operator([...base, historyPermission], f.ids[2]);
  const input = endIntent(user.id);
  const preview = await f.preview(input);
  const otherPreview = await f.preview(endIntent(other.id), second);
  const otp = await f.otp();
  const body = { ...input, requestId: preview.requestId, confirmed: true, otp: otp.current };
  await closed(await f.send("changes/apply", { ...body, otp: otp.wrong }), 422);
  const first = await ok(await f.send("changes/apply", body));
  await ok(await f.send("changes/apply", { ...body, otp: otp.wrong }));
  await ok(await f.send("changes/apply", { ...endIntent(other.id), requestId: otherPreview.requestId, confirmed: true, otp: otp.current }, second));
  await f.db.adminAccessLog.create({ data: {
    requestId: randomUUID(), operatorId: f.actor, action: "changes/apply", status: 200, at: plus(f.now, -91 * 86_400_000),
    changeTicketId: preview.requestId, changeAction: "member_sessions_end", reason: "security", targetKind: "member",
  } });
  process.env.ADMIN_LOCAL_ACTIONS = "";
  process.env.ADMIN_LOCAL_MEMBER_REFS = "";
  await closed(await f.send("changes/apply", body), 403);
  await closed(await f.send("members/history", { memberRef: user.id, page: 1, reasonCode: "offboarding" }), 400);
  const status = await ok(await f.send("changes/status", { requestId: preview.requestId }));
  assert.deepEqual([status.state, status.appliedAt], ["applied", first.appliedAt]);

  const history = (memberRef: string) => f.send("members/history", { memberRef, page: 1, reasonCode: "security_review" }, auditor).then(ok);
  const single = await history(user.id);
  assert.deepEqual(Object.keys(single).sort(), ["asOf", "entries", "memberRef", "page", "pageSize", "total", "version"]);
  assert.equal(single.total, 4);
  assert.deepEqual(single.entries.map((row: { status: number }) => row.status).sort(), [200, 200, 403, 422]);
  assert.equal(single.entries.every((row: { action: string; targetKind: string; targetOperatorId: number | null }) =>
    row.action === "member_sessions_end" && row.targetKind === "member" && row.targetOperatorId === null), true);
  const applied = single.entries.filter((row: { status: number }) => row.status === 200);
  assert.deepEqual(applied.map((row: { replayed: boolean }) => row.replayed).sort(), [false, true]);
  assert.equal((await history(other.id)).total, 1);
  const global = await ok(await f.send("settings/audit", { page: 1, filter: "changes" }));
  const globalWire = JSON.stringify(global);
  assert.equal([user.id, other.id, preview.requestId, otherPreview.requestId, f.token].some(value => globalWire.includes(value)), false);
  const readAudit = await f.db.adminAccessLog.findMany({
    where: { operatorId: f.ids[2], action: "members/history" }, select: { subject: true, reason: true, targetKind: true, status: true },
  });
  assert.deepEqual(readAudit, [
    { subject: null, reason: "security_review", targetKind: "member", status: 200 },
    { subject: null, reason: "security_review", targetKind: "member", status: 200 },
  ]);
});

const restrictionActions = ["member_restrict", "member_restore", "member_delete"];
const accountPermissions = ["members.restrict", "members.restore", "members.delete"];
const restrictionInput = (memberRef: string) => ({ intent: { action: "member_restrict", memberRef }, reasonCode: "terms_review" });
const restoreInput = (memberRef: string) => ({ intent: { action: "member_restore", memberRef }, reasonCode: "review_complete" });
const deletionInput = (memberRef: string, confirmGithubId: number, verification: string) =>
  ({ intent: { action: "member_delete", memberRef, confirmGithubId, verification }, reasonCode: "verified_request" });

function accountEnvironment(f: Awaited<ReturnType<typeof fixture>>, refs: string[], disposable = refs) {
  f.members(...refs);
  process.env.ADMIN_LOCAL_DELETE_MEMBER_REFS = disposable.join(",");
  process.env.ADMIN_LOCAL_ACTIONS = [...actions, ...restrictionActions].join(",");
  process.env.AUTH_SECRET = randomBytes(32).toString("base64url");
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("POLAR_") || name.startsWith("GITHUB_REPOSITORY_")) delete process.env[name];
  }
  return process.env.AUTH_SECRET;
}

async function grant(
  f: Awaited<ReturnType<typeof fixture>>, member: { id: string; githubId: number; memberActionVersion: number },
  overrides: Partial<Prisma.AccountDeletionGrantUncheckedCreateInput> = {},
) {
  const verification = randomBytes(32).toString("base64url");
  const grantRecord = {
    userId: member.id, issuedAt: plus(f.now, -1000), expiresAt: plus(f.now, 480_000), memberActionVersion: member.memberActionVersion,
    digest: hash(JSON.stringify(["stagekeeper-support-deletion-v1", member.id, member.githubId, member.memberActionVersion, verification])),
    ...overrides,
  };
  await f.db.accountDeletionGrant.upsert({ where: { userId: member.id }, create: grantRecord, update: grantRecord });
  return deletionInput(member.id, member.githubId, verification);
}

it("restricts and restores under separate authority, revokes old sessions and preserves 7B controls and running work", async t => {
  const f = await fixture(t, [...base, devicePermission, planPermission, historyPermission, ...accountPermissions]);
  const member = await f.member({ githubId: f.actor + 10 });
  const own = await f.member({ githubId: f.actor });
  const restorer = await f.operator([...base, "members.restore"]);
  accountEnvironment(f, [member.id, own.id]);
  await f.snapshot(member.id);
  await f.snapshot(own.id);
  const [project] = await f.projects(member.id, 1);
  const root = await f.credential(member.id);
  const child = await f.credential(member.id, { parentTokenId: root.id });
  const receipt = await f.pending(member.id);
  await f.db.agentRun.create({ data: { projectId: project.id, agent: "dev", stepId: "work", tokenId: root.id } });

  await closed(await f.send("members/controls", { memberRef: member.id, page: 1 }, restorer), 403);
  const controls = async (session = f.token) => ok(await f.send("members/controls", { memberRef: member.id, page: 1, includeAccount: true }, session));
  assert.equal((await controls()).accountStatus, "active");
  assert.equal((await controls()).deletionEligibility, "blocked");
  assert.deepEqual((await controls(restorer)).availableActions, []);
  const self = await ok(await f.send("members/controls", { memberRef: own.id, page: 1, includeAccount: true }));
  assert.equal(self.availableActions.some((action: string) => restrictionActions.includes(action)), false);
  await closed(await f.send("changes/preview", restrictionInput(own.id)), 403);
  await closed(await f.send("changes/preview", restoreInput(own.id)), 403);
  await closed(await f.send("changes/preview", deletionInput(own.id, own.githubId, randomBytes(32).toString("base64url"))), 403);
  await closed(await f.send("changes/preview", restoreInput(member.id)), 409);

  const restrict = restrictionInput(member.id);
  const prepared = await f.preview(restrict);
  assert.deepEqual(prepared.impact, {
    kind: "member", memberRef: member.id, before: "active", after: "restricted", affected: 1,
    runners: 1, pending: 1, web: true, openRuns: 1,
  });
  const applied = await ok(await f.send("changes/apply", { ...restrict, requestId: prepared.requestId, confirmed: true, otp: (await f.otp()).current }));
  const row = await f.db.user.findUniqueOrThrow({ where: { id: member.id } });
  assert.deepEqual([row.restrictedAt?.toISOString(), row.webSessionVersion, row.memberActionVersion], [applied.appliedAt, 1, 1]);
  assert.deepEqual((await f.db.userToken.findMany({
    where: { id: { in: [root.id, child.id] } }, select: { revokedAt: true },
  })).map(token => token.revokedAt?.toISOString()), [applied.appliedAt, applied.appliedAt]);
  assert.equal((await f.db.deviceConnectRequest.findUniqueOrThrow({ where: { id: receipt.id } })).state, "denied");
  const changed = await controls();
  assert.deepEqual([changed.accountStatus, changed.planEligibility], ["restricted", null]);
  assert.equal(changed.availableActions.includes("member_plan_change"), false);
  const earlier = await f.readControls(member.id);
  assert.deepEqual([earlier.planEligibility, earlier.availableActions, "accountStatus" in earlier, "deletionEligibility" in earlier],
    [null, ["member_device_revoke"], false, false]);
  await closed(await f.send("changes/preview", planIntent(member.id, "pro")), 409);
  await closed(await f.send("changes/preview", restrict), 409);
  const listed = (filter: string) => f.send("members/search", {
    search: { by: "githubId", value: member.githubId }, filters: { accountStatus: filter },
  }).then(ok);
  assert.equal((await listed("active")).total, 0);
  assert.equal((await listed("restricted")).items[0].accountStatus, "restricted");
  const detail = await ok(await f.send("members/detail", { memberRef: member.id, tab: "overview" }));
  assert.equal(detail.member.accountStatus, "restricted");
  assert.deepEqual((await controls(restorer)).availableActions, ["member_restore"]);

  const restore = restoreInput(member.id);
  const recovery = await f.preview(restore, restorer);
  assert.deepEqual(recovery.impact, {
    kind: "member", memberRef: member.id, before: "restricted", after: "active", affected: 0,
    runners: 0, pending: 0, web: true, openRuns: 1,
  });
  await ok(await f.send("changes/apply", { ...restore, requestId: recovery.requestId, confirmed: true, otp: (await f.otp()).current }, restorer));
  assert.equal((await f.db.user.findUniqueOrThrow({ where: { id: member.id } })).restrictedAt, null);
  assert.deepEqual(await f.versions(member.id), { webSessionVersion: 2, memberActionVersion: 2 });
  assert.equal(await f.db.userToken.count({ where: { userId: member.id, revokedAt: null } }), 0);
  assert.equal(await f.db.agentRun.count({ where: { projectId: project.id, closedAt: null } }), 1);
  const history = await ok(await f.send("members/history", { memberRef: member.id, page: 1, reasonCode: "change_review" }));
  assert.deepEqual(history.entries.map((entry: { action: string; before: string; after: string }) => [entry.action, entry.before, entry.after]),
    [["member_restore", "restricted", "active"], ["member_restrict", "active", "restricted"]]);
});

it("consumes a separately issued deletion grant atomically and keeps masked records and same-request recovery", async t => {
  const f = await fixture(t, [...base, historyPermission, "audit.read", "members.delete", "members.projects", "projects.read"]);
  const member = await f.member({ githubId: f.actor + 10, restrictedAt: plus(f.now, -3000) });
  const secret = accountEnvironment(f, [member.id]);
  const evidenceHash = f.proofHash(member.githubId, secret);
  await f.snapshot(member.id);
  const [first, disconnected] = await f.projects(member.id, 2);
  await f.db.project.update({ where: { id: disconnected.id }, data: { available: false, disconnectedAt: f.now } });
  const other = await f.member({ id: first.id, githubId: f.actor + 11 });
  const device = await f.credential(member.id);
  const runner = await f.credential(member.id, { parentTokenId: device.id });
  const approval = await grant(f, member);
  for (const name of ["GITHUB_REPOSITORY_ID", "GITHUB_REPOSITORY_OWNER", "GITHUB_REPOSITORY_OWNER_ID"]) process.env[name] = "synthetic-metadata";

  const listed = await ok(await f.send("members/controls", { memberRef: member.id, page: 1, includeAccount: true }));
  assert.deepEqual([listed.accountStatus, listed.deletionEligibility, listed.availableActions], ["restricted", "eligible", ["member_delete"]]);
  await closed(await f.send("members/controls", { memberRef: member.id, page: 1 }), 403);
  await ok(await f.send("members/detail", { memberRef: member.id, tab: "overview" }));
  await ok(await f.send("members/project", { memberRef: member.id, supportId: first.id }));
  await ok(await f.send("members/detail", { memberRef: other.id, tab: "overview" }));

  const preview = await f.preview(approval);
  assert.equal(Date.parse(preview.expiresAt) - Date.parse(preview.asOf), 300_000);
  assert.deepEqual(preview.impact, {
    kind: "member", memberRef: member.id, before: "restricted", after: "deleted", affected: 1,
    runners: 1, pending: 0, openRuns: 0, projects: 2, web: true,
  });
  const otp = await f.otp();
  const body = { ...approval, requestId: preview.requestId, confirmed: true, otp: otp.current };
  const otherSession = await f.session(f.actor);
  await closed(await f.send("changes/apply", body, otherSession), 404);
  await closed(await f.send("changes/apply", { ...body, otp: otp.wrong }), 422);
  await rejectAuditInsert(f, async () => {
    await closed(await f.send("changes/apply", body), 503);
    assert.equal(await f.db.user.count({ where: { id: member.id } }), 1);
    assert.equal(await f.db.accountDeletionGrant.count({ where: { userId: member.id } }), 1);
    assert.equal(await f.db.accountDeletion.count({ where: { githubIdHash: evidenceHash } }), 0);
    assert.equal(await f.db.adminAccessLog.count({ where: { action: "members/project", subject: first.id, operatorId: f.actor } }), 1);
    assert.equal((await ok(await f.send("changes/status", { requestId: preview.requestId }))).state, "prepared");
  });

  const applied = await ok(await f.send("changes/apply", body));
  assert.deepEqual([applied.affected, applied.state], [1, "applied"]);
  assert.equal(await f.db.user.count({ where: { id: member.id } }), 0);
  assert.equal(await f.db.user.count({ where: { id: other.id } }), 1);
  assert.equal(await f.db.project.count({ where: { id: { in: [first.id, disconnected.id] } } }), 0);
  assert.equal(await f.db.userToken.count({ where: { id: { in: [device.id, runner.id] } } }), 0);
  assert.equal(await f.db.accountDeletionGrant.count({ where: { userId: member.id } }), 0);
  assert.equal(await f.db.billingSnapshot.count({ where: { userId: member.id } }), 0);
  assert.equal(await f.db.accountDeletion.count({ where: { githubIdHash: evidenceHash } }), 1);
  assert.equal(await f.db.adminAccessLog.count({ where: { operatorId: f.actor, subject: member.id } }), 0);
  assert.equal(await f.db.adminAccessLog.count({ where: { operatorId: f.actor, action: "members/project", subject: first.id } }), 0);
  assert.equal(await f.db.adminAccessLog.count({ where: { operatorId: f.actor, action: "members/detail", subject: other.id } }), 1);
  const record = await f.db.adminChangeTicket.findUniqueOrThrow({ where: { id: preview.requestId } });
  assert.equal(record.targetMemberId, null);
  assert.equal(Object.values(record).some(value => value === approval.intent.verification || value === member.id || value === evidenceHash), false);

  const result = await ok(await f.send("changes/status", { requestId: preview.requestId }));
  const replay = await ok(await f.send("changes/apply", { ...body, otp: otp.wrong }));
  assert.deepEqual([result.appliedAt, replay.appliedAt, replay.replayed], [applied.appliedAt, applied.appliedAt, true]);
  await closed(await f.send("changes/preview", approval), 404);
  await closed(await f.send("members/history", { memberRef: member.id, page: 1, reasonCode: "change_review" }), 404);
  const sanitized = await ok(await f.send("settings/audit", { page: 1, filter: "changes" }));
  const wire = JSON.stringify(sanitized);
  assert.equal([member.id, first.id, approval.intent.verification, evidenceHash].some(value => wire.includes(value)), false);
  assert.equal(sanitized.entries.some((row: { action: string; before: string; after: string }) =>
    row.action === "member_delete" && row.before === "restricted" && row.after === "deleted"), true);
});

it("keeps grant state opaque and rejects scope, provider configuration, identity, expiry and replaced proofs", async t => {
  const f = await fixture(t, [...base, "members.delete"]);
  const user = await f.member({ githubId: f.actor + 20 });
  const outside = await f.member({ githubId: f.actor + 21 });
  const denied = await f.operator([...base, "members.restrict"]);
  accountEnvironment(f, [user.id, outside.id], [user.id]);
  await f.snapshot(user.id);
  await f.snapshot(outside.id);
  const include = (memberRef: string) => f.send("members/controls", { memberRef, page: 1, includeAccount: true }).then(ok);
  const noGrant = deletionInput(user.id, user.githubId, randomBytes(32).toString("base64url"));
  assert.equal((await include(user.id)).deletionEligibility, "eligible");
  assert.equal((await include(outside.id)).deletionEligibility, null);
  await closed(await f.send("changes/preview", noGrant), 409);
  const outsideGrant = await grant(f, outside);
  await closed(await f.send("changes/preview", outsideGrant), 403);
  const valid = await grant(f, user);
  await closed(await f.send("changes/preview", deletionInput(user.id, user.githubId, outsideGrant.intent.verification)), 409);
  await closed(await f.send("changes/preview", valid, denied), 403);
  await closed(await f.send("changes/preview", deletionInput(user.id, outside.githubId, valid.intent.verification)), 409);
  const invalidFormat = { ...valid, intent: { ...valid.intent, confirmGithubId: String(user.githubId) } };
  await closed(await f.send("changes/preview", invalidFormat), 400);
  await closed(await f.send("changes/preview", deletionInput(user.id, user.githubId, "A".repeat(42) + "B")), 400);
  for (const grants of ["", "*", user.id + "," + user.id, user.id + ",bad.ref"]) {
    process.env.ADMIN_LOCAL_DELETE_MEMBER_REFS = grants;
    await closed(await f.send("changes/preview", valid), 403);
  }
  process.env.ADMIN_LOCAL_DELETE_MEMBER_REFS = user.id;
  const secret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "local-incomplete";
  await closed(await f.send("changes/preview", valid), 403);
  process.env.AUTH_SECRET = secret;
  for (const name of [
    "POLAR_ACCESS_TOKEN", "POLAR_WEBHOOK_SECRET", "GITHUB_REPOSITORY_APP_ID", "GITHUB_REPOSITORY_VAULT_KEYS",
    "GITHUB_REPOSITORY_WEBHOOK_SECRET", "GITHUB_REPOSITORY_UNRECOGNIZED_CONFIG",
  ]) {
    process.env[name] = "synthetic-configured";
    assert.equal((await include(user.id)).deletionEligibility, null);
    await closed(await f.send("changes/preview", valid), 403);
    delete process.env[name];
  }

  for (const overrides of [
    { issuedAt: plus(f.now, 2000) },
    { expiresAt: plus(f.now, -1) },
    { expiresAt: plus(f.now, 900_000) },
    { memberActionVersion: 1 },
  ]) {
    const invalid = await grant(f, user, overrides);
    assert.equal((await include(user.id)).deletionEligibility, "eligible");
    await closed(await f.send("changes/preview", invalid), 409);
  }

  const { current, step } = await f.otp();
  await f.db.adminOperator.update({ where: { githubId: f.actor }, data: { lastStep: step + 1 } });
  const beforeOtp = await grant(f, user, { expiresAt: new Date((step + 2) * 30_000) });
  await closed(await f.send("changes/preview", beforeOtp), 409);
  await f.db.adminOperator.update({ where: { githubId: f.actor }, data: { lastStep: -1 } });

  const expiresAt = plus(await dbClock(f.db), 60_000);
  const first = await grant(f, user, { expiresAt });
  const prepared = await f.preview(first);
  assert.equal(prepared.expiresAt, expiresAt.toISOString());
  const replacement = await grant(f, user);
  await closed(await f.send("changes/apply", { ...first, requestId: prepared.requestId, confirmed: true, otp: current }), 409);
  assert.equal((await ok(await f.send("changes/status", { requestId: prepared.requestId }))).state, "conflict");
  await f.preview(replacement);
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.actor } })).lastStep, -1);
  assert.equal(await f.db.user.count({ where: { id: user.id } }), 1);
});

it("blocks support deletion while financial, connection and work state still require handling", async t => {
  const f = await fixture(t, [...base, "members.delete"]);
  const user = await f.member({ githubId: f.actor + 20 });
  accountEnvironment(f, [user.id]);
  const approval = await grant(f, user);
  const same = async () => {
    const data = await ok(await f.send("members/controls", { memberRef: user.id, page: 1, includeAccount: true }));
    assert.equal(data.deletionEligibility, "blocked");
    await closed(await f.send("changes/preview", approval), 409);
  };
  await same();
  await f.snapshot(user.id);
  const subscription = await f.db.subscription.create({ data: { userId: user.id, plan: "pro", source: "manual" } });
  await same();
  await f.db.subscription.update({ where: { id: subscription.id }, data: { plan: "free", cancelAtPeriodEnd: false } });
  await same();
  await f.db.subscription.delete({ where: { id: subscription.id } });
  await f.db.gitHubConnection.create({ data: { userId: user.id, githubId: String(user.githubId), revokedAt: f.now } });
  await same();
  await f.db.gitHubConnection.delete({ where: { userId: user.id } });
  const attempt = await f.db.gitHubConnectAttempt.create({ data: {
    id: randomUUID(), flowId: randomUUID(), userId: user.id, stateHash: hash(randomUUID()), browserHash: hash(randomUUID()),
    kind: "connect", status: "pending", expectedRevision: 0, expiresAt: plus(f.now, 300_000),
  } });
  await same();
  await f.db.gitHubConnectAttempt.update({ where: { id: attempt.id }, data: { status: "cancelled" } });
  const receipt = await f.pending(user.id);
  await same();
  await f.db.deviceConnectRequest.update({ where: { id: receipt.id }, data: { state: "denied" } });

  const [project] = await f.projects(user.id, 1);
  const backlog = await f.db.backlogItem.create({ data: { projectId: project.id, key: "R-2", title: "synthetic", area: "web", source: "test" } });
  const board = await f.db.boardItem.create({ data: { projectId: project.id, backlogItemId: backlog.id, agent: "dev", status: "implementing", reason: "synthetic", results: [] } });
  await same();
  await f.db.boardItem.update({ where: { id: board.id }, data: { status: "done" } });
  const activeAgent = await f.db.agentRun.create({ data: { projectId: project.id, tokenId: randomUUID(), agent: "dev", stepId: "work" } });
  await same();
  await f.db.agentRun.update({ where: { id: activeAgent.id }, data: { closedAt: f.now } });
  const version = await seedPipelineVersion(f.db, { projectId: project.id, version: 1, nodes: ["plan"], gates: [], createdBy: "synthetic" });
  const run = await f.db.pipelineRun.create({ data: { boardItemId: board.id, versionId: version.id, node: "plan" } });
  await same();
  await f.db.pipelineRun.update({ where: { id: run.id }, data: { closedAt: f.now } });
  const work = await f.db.pipelineWorkRun.create({
    data: { projectId: project.id, versionId: version.id, node: "plan", entryId: randomUUID(), inputKey: "synthetic" },
  });
  await same();
  await f.db.pipelineWorkRun.update({ where: { id: work.id }, data: { closedAt: f.now } });
  const acceptable = await f.preview(approval);
  assert.deepEqual([acceptable.impact.before, acceptable.impact.after, acceptable.impact.openRuns, acceptable.impact.projects], ["active", "deleted", 0, 1]);
});

async function waitingReaders(db: PrismaClient, count: number, lockMode: "FOR UPDATE" | "FOR KEY SHARE" | "ANY") {
  await until(async () => {
    const [row] = await db.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database()
        AND cardinality(pg_blocking_pids(pid)) > 0 AND query LIKE '%"User"%'
        AND (${lockMode} = 'ANY' OR query LIKE ('%' || ${lockMode} || '%'))
    `;
    return row.count >= count;
  });
}

it("orders existing read audit against direct deletion in both directions and rejects a concurrent support delete without another proof", async t => {
  const f = await fixture(t, [...base, "members.delete", "members.projects", "projects.read"]);
  const first = await f.member({ githubId: f.actor + 40 });
  const second = await f.member({ githubId: f.actor + 41 });
  const secret = accountEnvironment(f, [first.id, second.id]);
  const firstHash = f.proofHash(first.githubId, secret);
  const secondHash = f.proofHash(second.githubId, secret);
  const holdAudit = checkpoint();
  const extended = f.db.$extends({ query: { adminAccessLog: { async create({ args, query }) {
    if (args.data.action === "members/detail") await holdAudit.hook();
    return query(args);
  } } } }) as unknown as PrismaClient;
  const readingFirst = serveAdmin(f.request("members/detail", { memberRef: first.id, tab: "overview" }), extended);
  let directFirst: Promise<{ deleted: boolean }> | undefined;
  try {
    await holdAudit.entered();
    directFirst = f.parallel.$transaction(tx => deleteAccountIn(tx, { userId: first.id, secret, now: f.now }));
    await waitingReaders(f.probe, 1, "FOR UPDATE");
  } finally {
    holdAudit.release();
    await Promise.all([readingFirst, directFirst]);
  }
  await ok(await readingFirst);
  assert.equal((await directFirst)?.deleted, true);
  assert.equal(await f.db.adminAccessLog.count({ where: { operatorId: f.actor, action: "members/detail", subject: first.id } }), 0);
  assert.equal(await f.db.accountDeletion.count({ where: { githubIdHash: firstHash } }), 1);

  await f.snapshot(second.id);
  const approval = await grant(f, second);
  const preview = await f.preview(approval);
  const otp = (await f.otp()).current;
  const holdDelete = checkpoint();
  const directSecond = f.parallel.$transaction(async tx => {
    const deleted = await deleteAccountIn(tx, { userId: second.id, secret, now: f.now });
    await holdDelete.hook();
    return deleted;
  }, { timeout: 7500 });
  let readingSecond: Promise<Response> | undefined;
  let support: Promise<Response> | undefined;
  try {
    await holdDelete.entered();
    readingSecond = f.send("members/detail", { memberRef: second.id, tab: "overview" });
    support = f.send("changes/apply", { ...approval, requestId: preview.requestId, confirmed: true, otp });
    await waitingReaders(f.probe, 2, "ANY");
  } finally {
    holdDelete.release();
    await Promise.all([directSecond, readingSecond, support]);
  }
  await closed(await readingSecond, 503);
  await closed(await support, 409);
  await closed(await f.send("members/detail", { memberRef: second.id, tab: "overview" }), 404);
  assert.equal(await f.db.adminAccessLog.count({ where: { operatorId: f.actor, subject: second.id } }), 0);
  assert.equal(await f.db.accountDeletion.count({ where: { githubIdHash: secondHash } }), 1);
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.actor } })).lastStep, -1);
});
