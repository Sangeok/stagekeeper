import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { deleteAccountIn } from "../../../src/server/account/api";
import { serveAdmin } from "../../../src/server/admin/handler";
import { rolePermissions } from "../../../src/server/admin/settings-policy";
import { handleServiceGuidance } from "../../../src/server/operations/guidance-request";
import { connections, fixture, seedPipelineVersion, testDatabaseUrl } from "./support";

const origin = "https://stagekeeper.dev";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const period = { from: "2014-01-01", until: "2014-01-03" };
const joinDate = new Date("2014-01-01T03:00:00.000Z");

async function ownerFixture(t: TestContext) {
  const pool = connections(2);
  const [db, probe] = pool.all;
  const keys = generateKeyPairSync("ed25519");
  const owner = randomInt(1_800_000_000, 1_899_999_999);
  const ordinary = owner + 1;
  const ids = [owner, ordinary];
  const original = process.env;
  const nonces: string[] = [];
  const refs: string[] = [];
  let guideTouched = false;
  const deletionDates: Date[] = [];
  const ordinarySecret = randomBytes(20);
  process.env = {
    ...original, ADMIN_REALM: "production", VERCEL_ENV: "production", VERCEL: "1",
    ADMIN_SERVICE_ORIGIN: origin, HARNESS_PUBLIC_URL: origin, ADMIN_OWNER_GITHUB_ID: String(owner),
    ADMIN_OWNER_AUTH: "github", ADMIN_OWNER_CANDIDATE_IDS: String(ordinary),
    ADMIN_VERIFY_KEY: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    DATABASE_URL: testDatabaseUrl(), ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
    ADMIN_OTP_KEYS: JSON.stringify({ [ordinary]: ordinarySecret.toString("hex") }),
  };
  delete process.env.STAGEKEEPER_LOCAL_GUIDANCE;
  delete process.env.STAGEKEEPER_LOCAL_OPERATIONS;
  delete process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER;
  t.after(async () => {
    process.env = original;
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: nonces } } });
      await db.adminNonce.deleteMany({ where: { id: { in: nonces } } });
      await db.adminChangeTicket.deleteMany({ where: { operatorId: { in: ids } } });
      await db.adminSession.deleteMany({ where: { operatorId: { in: ids } } });
      await db.serviceNotice.deleteMany({ where: { createdBy: owner } });
      if (guideTouched) await db.serviceDisplaySetting.deleteMany({ where: { key: "project_guide" } });
      await db.adminOperator.deleteMany({ where: { githubId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: refs } } });
      await db.accountDeletion.deleteMany({ where: { deletedAt: { in: deletionDates } } });
    } finally {
      await pool.disconnect();
    }
  });
  for (const githubId of ids) {
    await db.adminOperator.create({ data: { githubId, active: true, permissions: rolePermissions.admin } });
  }
  function request(operation: string, input: unknown, session = "") {
    const method = operation === "access" ? "GET" : "POST";
    const path = "/api/admin/v1/" + operation;
    const body = method === "GET" ? "" : JSON.stringify(input);
    const nonce = randomUUID();
    const time = String(Date.now());
    nonces.push(nonce);
    const message = ["stagekeeper-admin-v1", "production", origin, method, path, time, nonce, hash(session), hash(body)].join("\n");
    return new Request(origin + path, { method, ...(method === "POST" && { body }), headers: {
      host: new URL(origin).host, "x-admin-proof": sign(null, Buffer.from(message), keys.privateKey).toString("base64url"),
      "x-admin-time": time, "x-admin-nonce": nonce, "x-admin-session": session,
    } });
  }
  const begin = await serveAdmin(request("session/begin", { githubId: owner }), db);
  assert.equal(begin.status, 200);
  const login = await begin.json();
  assert.deepEqual(Object.keys(login), ["session"]);
  assert.match(login.session, /^[A-Za-z0-9_-]{43}$/);
  const pending = await ok(await serveAdmin(request("session/begin", { githubId: ordinary }), db));
  assert.deepEqual(Object.keys(pending), ["challenge"]);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", ordinarySecret).update(counter).digest();
  const otp = String((mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
  const verified = await ok(await serveAdmin(request("session/verify", { challenge: pending.challenge, otp }), db));
  assert.deepEqual(Object.keys(verified), ["session"]);
  const legacy = verified.session;
  const send = (operation: string, input: unknown = {}, session: string = login.session) => serveAdmin(request(operation, input, session), db);
  async function member() {
    const data = await fixture(db);
    refs.push(data.userId);
    await db.user.update({ where: { id: data.userId }, data: { createdAt: joinDate } });
    return { ...data, memberRef: data.userId, supportId: data.projectId };
  }
  async function preview(intent: object, reasonCode = "execution_support") {
    return ok(await send("changes/preview", { intent, reasonCode }));
  }
  const apply = (intent: object, requestId: string, reasonCode = "execution_support", client = db) =>
    serveAdmin(request("changes/apply", { intent, reasonCode, requestId, confirmed: true }, login.session), client);
  return {
    db, probe, owner, ordinary, legacy, send, member, preview, apply,
    trackGuide: () => { guideTouched = true; },
    trackDeletion: (at: Date) => { deletionDates.push(at); },
  };
}

async function ok(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return response.json();
}

it("allows signed production owner aggregates and billing evidence without collecting new measurements or granting another admin visibility", async t => {
  const f = await ownerFixture(t);
  const target = await f.member();
  const access = await ok(await f.send("access"));
  assert.equal(access.owner, true);
  assert.equal(access.authentication, "github");
  assert.equal(access.permissions.length, 22);
  const other = await ok(await f.send("access", {}, f.legacy));
  assert.equal("owner" in other, false);
  assert.equal("authentication" in other, false);
  assert.equal((await f.send("settings/operators", { page: 1 }, f.legacy)).status, 403);
  assert.equal((await f.send("settings/operators", { page: 1 })).status, 200);
  for (const operation of ["analytics", "projects", "pipelines", "dashboard", "operations", "billing"]) {
    const body = operation === "dashboard" ? { ...period, compare: "none" } : period;
    const owned = await ok(await f.send("metrics/" + operation, body));
    const ordinary = await ok(await f.send("metrics/" + operation, body, f.legacy));
    assert.equal(ordinary.state, "withheld");
    assert.equal(ordinary.data, null);
    if (operation === "billing") {
      assert.equal(owned.state, "withheld");
      assert.equal(owned.data, null);
    } else {
      assert(["ready", "empty"].includes(owned.state), operation);
      assert(!JSON.stringify(owned).includes(target.memberRef));
      assert(!JSON.stringify(owned).includes(target.supportId));
    }
    if (operation === "operations") {
      assert.equal(owned.data.source.enabled, false);
      assert.equal(owned.data.source.firstAt, null);
    }
    if (operation === "analytics") {
      assert.equal(owned.data.web.since, null);
      assert.deepEqual(owned.data.web.rows, []);
    }
  }
  const input = { memberRef: target.memberRef, reasonCode: "payment_support", page: 1 };
  const billing = await ok(await f.send("members/billing", input));
  assert.equal(billing.coverage.state, "missing");
  assert.equal((await f.send("members/billing", input, f.legacy)).status, 403);
  assert.equal(await f.db.usageDaily.count(), 0);
  assert.equal(await f.db.opsBucket.count(), 0);
  assert.equal(await f.db.billingSnapshot.count(), 0);
});

it("changes project runner and automation independently, preserving active run records and rejecting stale or unowned targets", async t => {
  const f = await ownerFixture(t);
  const target = await f.member();
  const other = await f.member();
  const identity = { memberRef: target.memberRef, supportId: target.supportId };
  const detail = () => f.send("members/project", identity).then(ok);
  assert.deepEqual((await detail()).controls, { runnerPaused: false, automationPaused: false, available: true });
  const ordinaryDetail = await ok(await f.send("members/project", identity, f.legacy));
  assert.equal("controls" in ordinaryDetail, false);
  const version = await seedPipelineVersion(f.db, { projectId: target.supportId, version: 1, nodes: ["scout"], gates: [], createdBy: "fixture" });
  const work = await f.db.pipelineWorkRun.create({ data: { projectId: target.supportId, versionId: version.id, node: "scout", entryId: randomUUID(), inputKey: "fixture" } });
  const runner = await f.db.runner.create({ data: {
    projectId: target.supportId, session: randomUUID(), tokenId: randomUUID(), mode: "resident",
    host: "fixture", branch: "main", permission: "allowlist", state: "working", startedAt: joinDate, seenAt: joinDate,
  } });
  const pause = { action: "project_runner_pause", ...identity };
  const resume = { action: "project_runner_resume", ...identity };
  const stopAutomation = { action: "project_automation_pause", ...identity };
  const startAutomation = { action: "project_automation_resume", ...identity };
  const forbidden = await f.send("changes/preview", { intent: pause, reasonCode: "execution_support" }, f.legacy);
  assert.equal(forbidden.status, 403);
  const wrongTarget = await f.send("changes/preview", { intent: { ...pause, memberRef: other.memberRef }, reasonCode: "execution_support" });
  assert.equal(wrongTarget.status, 404);
  const ticket = await f.preview(pause);
  assert.deepEqual(ticket.impact, { kind: "project", ...identity, before: "running", after: "paused", affected: 1 });
  assert.equal(ticket.confirmationMode, "github");
  const deniedAudit = f.db.$extends({ query: { adminAccessLog: {
    async create({ args, query }) {
      if (args.data.action === "changes/apply") throw new Error("Synthetic audit failure");
      return query(args);
    },
  } } });
  assert.equal((await f.apply(pause, ticket.requestId, "execution_support", deniedAudit as unknown as typeof f.db)).status, 503);
  assert.equal((await detail()).controls.runnerPaused, false);
  assert.equal((await f.db.adminChangeTicket.findUniqueOrThrow({ where: { id: ticket.requestId } })).state, "prepared");
  await ok(await f.apply(pause, ticket.requestId));
  assert.deepEqual((await detail()).controls, { runnerPaused: true, automationPaused: false, available: true });
  const replay = await ok(await f.apply(pause, ticket.requestId));
  assert.equal(replay.replayed, true);
  const stop = await f.preview(stopAutomation);
  await ok(await f.apply(stopAutomation, stop.requestId));
  assert.deepEqual((await detail()).controls, { runnerPaused: true, automationPaused: true, available: true });
  assert.deepEqual(await f.db.pipelineWorkRun.findUnique({ where: { id: work.id } }), work);
  assert.deepEqual(await f.db.runner.findUnique({ where: { projectId: target.supportId } }), runner);
  const stale = await f.preview(resume);
  await f.probe.project.update({ where: { id: identity.supportId }, data: { runnerPausedAt: null } });
  await f.probe.project.update({ where: { id: identity.supportId }, data: { runnerPausedAt: new Date() } });
  assert.equal((await f.apply(resume, stale.requestId)).status, 409);
  await ok(await f.apply(resume, (await f.preview(resume)).requestId));
  await ok(await f.apply(startAutomation, (await f.preview(startAutomation)).requestId));
  assert.deepEqual((await detail()).controls, { runnerPaused: false, automationPaused: false, available: true });
  assert.deepEqual(await f.db.pipelineWorkRun.findUnique({ where: { id: work.id } }), work);
  assert.deepEqual(await f.db.runner.findUnique({ where: { projectId: target.supportId } }), runner);
  assert.equal(await f.db.pipelineWorkRun.count({ where: { projectId: identity.supportId } }), 1);
  const audit = await f.db.adminAccessLog.findFirstOrThrow({ where: { changeTicketId: ticket.requestId, action: "changes/apply", replayed: false } });
  assert.deepEqual([audit.status, audit.targetKind, audit.changeAction, audit.reason, audit.before, audit.after, audit.affected, audit.subject],
    [200, "project", "project_runner_pause", "execution_support", "running", "paused", 1, identity.supportId]);
  const limited = await f.preview(pause);
  await f.db.project.update({ where: { id: identity.supportId }, data: { available: false } });
  assert.equal((await f.apply(pause, limited.requestId)).status, 409);
  assert.deepEqual((await detail()).controls, { runnerPaused: false, automationPaused: false, available: false });
  assert.equal((await f.send("changes/preview", { intent: pause, reasonCode: "execution_support" })).status, 409);
  await f.db.project.update({ where: { id: identity.supportId }, data: { available: true } });
  await f.db.user.update({ where: { id: identity.memberRef }, data: { restrictedAt: new Date() } });
  assert.equal((await detail()).controls.available, false);
  assert.equal((await f.send("changes/preview", { intent: pause, reasonCode: "execution_support" })).status, 409);
  const deletedAt = new Date(Date.now() - randomInt(1, 86_400_000));
  assert.equal(await f.db.accountDeletion.count({ where: { deletedAt } }), 0);
  f.trackDeletion(deletedAt);
  assert.deepEqual(await f.db.$transaction(tx => deleteAccountIn(tx, {
    userId: identity.memberRef, secret: randomBytes(32).toString("hex"), now: deletedAt,
  })), { deleted: true });
  assert.equal(await f.db.project.count({ where: { id: identity.supportId } }), 0);
  assert.equal(await f.db.adminAccessLog.count({ where: { subject: identity.supportId } }), 0);
  const afterDeletion = await ok(await f.apply(pause, ticket.requestId));
  assert.equal(afterDeletion.replayed, true);
  assert.equal(await f.db.adminAccessLog.count({ where: { subject: identity.supportId } }), 0);
  assert.equal((await f.db.adminChangeTicket.findUniqueOrThrow({ where: { id: ticket.requestId } })).targetMemberId, null);
});

it("publishes owner guidance to a current customer session on the selected surface and ends it without exposing admin metadata", async t => {
  const f = await ownerFixture(t);
  const target = await f.member();
  const title = "Synthetic update";
  const message = "Projects remain available during this test.";
  const intent = { action: "notice_publish", kind: "announcement", surface: "projects", title, message, startsAt: null, endsAt: new Date(Date.now() + 3_600_000).toISOString() };
  assert.equal(await f.db.serviceDisplaySetting.count({ where: { key: "project_guide" } }), 0);
  f.trackGuide();
  const update = { action: "setting_update", key: "project_guide", value: "guide_on", revision: 0 };
  await ok(await f.apply(update, (await f.preview(update, "display_change")).requestId, "display_change"));
  const ready = await f.preview(intent, "service_update");
  await ok(await f.apply(intent, ready.requestId, "service_update"));
  const customer = (surface: string, config = process.env, headers: Record<string, string> = {}) =>
    handleServiceGuidance(f.db, config, new Request(origin + "/api/service-guidance?surface=" + surface, { headers: {
      host: new URL(origin).host, "x-forwarded-proto": "https", "sec-fetch-site": "same-origin", ...headers,
    } }), async () => ({ id: target.memberRef, restricted: false, webSessionVersion: 0 }));
  const project = await ok(await customer("projects"));
  assert.equal(project.projectGuide, true);
  assert.equal(project.notice.title, title);
  assert.equal(project.notice.message, message);
  assert.equal(project.notice.state, "live");
  assert.deepEqual(Object.keys(project.notice).sort(), ["endsAt", "kind", "message", "startsAt", "state", "title"]);
  const devices = await ok(await customer("devices"));
  assert.equal(devices.notice, null);
  assert.equal(devices.projectGuide, false);
  assert.equal((await customer("projects", { ...process.env, VERCEL_ENV: "preview" })).status, 404);
  assert.equal((await customer("projects", { ...process.env, ADMIN_OWNER_AUTH: undefined })).status, 404);
  assert.equal((await customer("projects", { ...process.env, DATABASE_URL: testDatabaseUrl().replace(/\/stagekeeper_test_[^/?]+$/, "/wrong_fixture") })).status, 404);
  assert.equal((await customer("projects", process.env, { "x-forwarded-proto": "http" })).status, 404);
  const notice = await f.db.serviceNotice.findFirstOrThrow({ where: { createdBy: f.owner } });
  const end = { action: "notice_end", noticeRef: notice.id };
  await ok(await f.apply(end, (await f.preview(end, "notice_complete")).requestId, "notice_complete"));
  assert.equal((await ok(await customer("projects"))).notice, null);
  const restore = { action: "setting_restore", key: "project_guide", revision: 1 };
  await ok(await f.apply(restore, (await f.preview(restore, "restore_previous")).requestId, "restore_previous"));
  assert.equal((await ok(await customer("projects"))).projectGuide, false);
  await f.db.user.update({ where: { id: target.memberRef }, data: { webSessionVersion: 1 } });
  assert.equal((await customer("projects")).status, 401);
  await f.db.adminOperator.update({ where: { githubId: f.owner }, data: { active: false } });
  assert.equal((await f.send("changes/preview", { intent, reasonCode: "service_update" })).status, 401);
});
