import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { PrismaClient, ServiceNoticeSurface } from "../../../src/generated/prisma/client";
import { serveAdmin } from "../../../src/server/admin/handler";
import { checkpoint, connections, testDatabaseUrl } from "./support";

const actions = ["notice_publish", "notice_cancel", "notice_end", "setting_update", "setting_restore"];
const notices = "operations.notices";
const settings = "operations.settings";
const origin = "http://127.0.0.1:54738";
const base = new Date("2026-12-13T14:30:00.000Z");
const hour = 3_600_000;
const day = 24 * hour;
const plus = (stamp: Date, ms: number) => new Date(stamp.getTime() + ms);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const publish = (overrides: Record<string, unknown> = {}) => ({
  intent: {
    action: "notice_publish", kind: "announcement", surface: "projects", title: "Synthetic service update",
    message: "Projects remain available during the test window.", startsAt: null, endsAt: plus(base, 2 * hour).toISOString(), ...overrides,
  },
  reasonCode: overrides.kind === "maintenance" ? "planned_maintenance" : "service_update",
});
const close = (action: "notice_cancel" | "notice_end", noticeRef: string) => ({
  intent: { action, noticeRef }, reasonCode: action === "notice_end" ? "notice_complete" : "schedule_change",
});
const update = (key: string, value: string, revision: number) =>
  ({ intent: { action: "setting_update", key, value, revision }, reasonCode: "display_change" });
const restore = (key: string, revision: number) => ({ intent: { action: "setting_restore", key, revision }, reasonCode: "restore_previous" });

function code(secret: Buffer, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function fixture(t: TestContext, permissions = [notices, settings, "audit.read", "operators.manage"]) {
  const pool = connections(3);
  const [db, parallel, probe] = pool.all;
  const first = randomInt(1_520_000_000, 1_619_999_000);
  const ids = [first, first + 1, first + 2, first + 3];
  const previousEnv = process.env;
  const originalSettingKeys = await db.serviceDisplaySetting.count();
  const originalNoticeCount = await db.serviceNotice.count();
  try {
    assert.equal(originalSettingKeys, 0);
    assert.equal(originalNoticeCount, 0);
    assert.equal(await db.adminOperator.count({ where: { githubId: { in: ids } } }), 0);
  } catch (error) {
    await pool.disconnect();
    throw error;
  }
  const signed = generateKeyPairSync("ed25519");
  const secret = randomBytes(20);
  const nonces: string[] = [];
  let now = base;
  const timed = (connected: PrismaClient) => connected.$extends({ query: { async $queryRaw({ args, query }) {
    if (JSON.stringify(args).includes("clock_timestamp")) return [{ now }];
    return query(args);
  } } }) as unknown as PrismaClient;
  const service = timed(db);
  process.env = {
    ...previousEnv, DATABASE_URL: testDatabaseUrl(), ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin, HARNESS_PUBLIC_URL: origin,
    ADMIN_VERIFY_KEY: signed.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_OTP_KEYS: JSON.stringify(Object.fromEntries(ids.map(id => [id, secret.toString("hex")]))),
    ADMIN_LOCAL_ACTIONS: actions.join(","), ADMIN_LOCAL_OPERATOR_IDS: ids.join(","), STAGEKEEPER_LOCAL_GUIDANCE: "1",
  };
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  t.after(async () => {
    process.env = previousEnv;
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: nonces } } });
      await db.adminNonce.deleteMany({ where: { id: { in: nonces } } });
      await db.adminChangeTicket.deleteMany({ where: { operatorId: { in: ids } } });
      await db.serviceNotice.deleteMany({ where: { createdBy: { in: ids } } });
      await db.adminOperator.deleteMany({ where: { githubId: { in: ids } } });
      if (originalSettingKeys === 0) await db.serviceDisplaySetting.deleteMany();
    } finally {
      await pool.disconnect();
    }
  });

  async function operator(grants: string[], id = ids[1]) {
    await db.adminOperator.create({ data: { githubId: id, active: true, permissions: grants } });
    const raw = randomBytes(32).toString("base64url");
    await db.adminSession.create({
      data: { digest: hash(raw), operatorId: id, verified: true, touchedAt: now, expiresAt: plus(base, 8 * hour) },
    });
    return raw;
  }
  const token = await operator(permissions, first);
  function request(op: string, input: unknown = {}, actor = token, nonce = randomUUID()) {
    const path = "/api/admin/v1/" + op;
    const method = op === "access" ? "GET" : "POST";
    const serialized = method === "GET" ? "" : JSON.stringify(input);
    const at = String(Date.now());
    nonces.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", "local", origin, method, path, at, nonce, hash(actor), hash(serialized),
    ].join("\n")), signed.privateKey).toString("base64url");
    return new Request(origin + path, { method, ...(method === "POST" ? { body: serialized } : {}), headers: {
      host: new URL(origin).host, "x-admin-time": at, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": actor,
    } });
  }
  const send = (op: string, body?: unknown, actor = token) => serveAdmin(request(op, body, actor), service);
  const preview = (body: unknown, actor = token) => send("changes/preview", body, actor).then(ok);
  const otp = () => {
    const step = Math.floor(now.getTime() / 30_000);
    const valid = code(secret, step);
    const previous = code(secret, step - 1);
    return { step, valid, wrong: ["123456", "123457", "123458"].find(value => value !== valid && value !== previous)! };
  };
  const apply = (body: object, requestId: string, actor = token, value = otp().valid) => send("changes/apply", {
    ...body, requestId, confirmed: true, otp: value,
  }, actor);
  const readNotices = (filter = "all", actor = token, page = 1) => send("operations/notices", { page, filter }, actor).then(ok);
  const readSettings = (actor = token, page = 1) => send("operations/settings", { page }, actor).then(ok);
  const time = async (stamp: Date) => {
    now = stamp;
    await db.adminSession.updateMany({ where: { operatorId: { in: ids } }, data: { touchedAt: now } });
  };
  const advance = (ms: number) => { now = plus(now, ms); };
  return { db, parallel, probe, first, ids, token, timed, operator, request, send, preview, apply, otp, time, advance, readNotices, readSettings };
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

it("separates notice, settings, observation and audit permissions and gates only writes on the display switch", async t => {
  const f = await fixture(t);
  const noticeRole = await f.operator([notices]);
  const settingsRole = await f.operator([settings], f.ids[2]);
  const observer = await f.operator(["operations.read"], f.ids[3]);
  assert.deepEqual((await ok(await f.send("access", undefined, noticeRole))).permissions, [notices]);
  assert.deepEqual((await ok(await f.send("access", undefined, settingsRole))).permissions, [settings]);
  assert.deepEqual((await ok(await f.send("access", undefined, observer))).permissions, ["operations.read"]);
  await closed(await f.send("operations/notices", { page: 1, filter: "all" }, settingsRole), 403);
  await closed(await f.send("operations/settings", { page: 1 }, noticeRole), 403);
  await closed(await f.send("operations/notices", { page: 1, filter: "all" }, observer), 403);
  await closed(await f.send("operations/settings", { page: 1 }, observer), 403);
  await closed(await f.send("settings/audit", { page: 1, filter: "changes" }, settingsRole), 403);
  await closed(await f.send("members/search", {}, noticeRole), 403);
  await closed(await f.send("changes/preview", update("project_guide", "guide_on", 0), noticeRole), 403);
  await closed(await f.send("changes/preview", publish(), settingsRole), 403);
  assert.deepEqual((await f.readNotices("all", noticeRole)).availableActions, actions.slice(0, 3));
  assert.deepEqual((await f.readSettings(settingsRole)).availableActions, actions.slice(3));
  assert.deepEqual((await ok(await f.send("settings/operators", { page: 1 }))).availableActions, []);
  await closed(await f.send("operations/settings", { page: 1, filter: "all" }, settingsRole), 400);
  await closed(await f.send("operations/notices", { page: 0, filter: "all" }, noticeRole), 400);
  await closed(await f.send("operations/notices", { page: 1, filter: "other" }, noticeRole), 400);

  const input = publish();
  const preview = await f.preview(input, noticeRole);
  for (const value of [undefined, "0", "enabled"]) {
    if (value === undefined) delete process.env.STAGEKEEPER_LOCAL_GUIDANCE;
    else process.env.STAGEKEEPER_LOCAL_GUIDANCE = value;
    const list = await f.readNotices("all", noticeRole);
    assert.deepEqual([list.enabled, list.availableActions, list.maintenanceLead], [false, [], "lead_at_start"]);
    const current = await f.readSettings(settingsRole);
    assert.deepEqual([current.enabled, current.availableActions], [false, []]);
    await closed(await f.apply(input, preview.requestId, noticeRole), 403);
    assert.equal((await ok(await f.send("changes/status", { requestId: preview.requestId }, noticeRole))).state, "prepared");
  }

  process.env.STAGEKEEPER_LOCAL_GUIDANCE = "1";
  process.env.HARNESS_PUBLIC_URL = "http://127.0.0.1:54739";
  assert.equal((await f.readNotices("all", noticeRole)).enabled, false);
  await closed(await f.send("changes/preview", input, noticeRole), 403);
  process.env.HARNESS_PUBLIC_URL = origin;
  process.env.ADMIN_LOCAL_ACTIONS = actions.join(",") + ",unknown_notice_action";
  assert.deepEqual((await f.readNotices("all", noticeRole)).availableActions, []);
  process.env.ADMIN_LOCAL_ACTIONS = actions.join(",");
  process.env.VERCEL = "1";
  await closed(await f.send("operations/notices", { page: 1, filter: "all" }, noticeRole), 403);
  assert.deepEqual((await ok(await f.send("access", undefined, noticeRole))).permissions, []);
});

it("uses the actual UTC application time for immediate publication and preserves the original result on retransmission", async t => {
  const f = await fixture(t);
  const input = publish();
  const preview = await f.preview(input);
  assert.deepEqual(preview.impact, {
    kind: "notice", noticeRef: null, noticeKind: "announcement", surface: "projects", title: input.intent.title, message: input.intent.message,
    visibleFrom: null, startsAt: null, endsAt: input.intent.endsAt, before: "absent", after: "live", affected: 1,
  });
  assert.equal(await f.db.serviceNotice.count({ where: { createdBy: f.first } }), 0);
  f.advance(65_000);
  const applied = await ok(await f.apply(input, preview.requestId));
  const stored = await f.db.serviceNotice.findFirstOrThrow({ where: { createdBy: f.first } });
  assert.deepEqual([stored.visibleFrom, stored.startsAt, stored.createdAt].map(time => time.toISOString()),
    [applied.appliedAt, applied.appliedAt, applied.appliedAt]);
  assert.equal(stored.endsAt.toISOString(), input.intent.endsAt);
  assert.notEqual(stored.id, preview.requestId);
  const ticket = await f.db.adminChangeTicket.findUniqueOrThrow({ where: { id: preview.requestId } });
  assert.equal(Object.values(ticket).some(value => value === input.intent.title || value === input.intent.message || value === stored.id), false);

  const duplicate = await ok(await f.apply(input, preview.requestId, f.token, f.otp().wrong));
  assert.deepEqual([duplicate.appliedAt, duplicate.affected, duplicate.replayed], [applied.appliedAt, 1, true]);
  const audit = await ok(await f.send("settings/audit", { page: 1, filter: "changes" }));
  const wire = JSON.stringify(audit);
  assert.equal([input.intent.title, input.intent.message, stored.id].some(value => wire.includes(value)), false);
  assert.deepEqual(audit.entries.filter((entry: { action: string }) => entry.action === "notice_publish")
    .map((entry: { replayed: boolean }) => entry.replayed).sort(), [false, true]);

  await closed(await f.send("changes/preview", close("notice_cancel", stored.id)), 409);
  const list = await f.readNotices("live");
  assert.deepEqual(Object.keys(list.entries[0]).sort(), [
    "closedAt", "closedBy", "createdAt", "createdBy", "endsAt", "kind", "message", "noticeRef", "startsAt", "state", "surface", "title", "visibleFrom",
  ]);
  const endTime = plus(base, 2 * hour);
  await f.time(endTime);
  assert.equal((await f.readNotices("live")).total, 0);
  const expired = await f.readNotices("expired", f.token, 1_000_000);
  assert.deepEqual([expired.total, expired.page, expired.entries[0].state, expired.entries[0].closedAt], [1, 1, "expired", null]);
  await closed(await f.send("changes/preview", close("notice_end", stored.id)), 409);
});

it("fixes the maintenance lead at publication, shows the Korean midnight UTC boundary and prevents cancellation once live", async t => {
  const f = await fixture(t);
  const noticeRole = await f.operator([notices]);
  const lead = update("maintenance_lead", "lead_1h", 0);
  const planned = await f.preview(lead);
  await ok(await f.apply(lead, planned.requestId));
  const startsAt = plus(base, 2 * hour);
  const endsAt = plus(base, 3 * hour);
  const input = publish({ kind: "maintenance", startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() });
  const preview = await f.preview(input, noticeRole);
  assert.deepEqual([preview.impact.visibleFrom, preview.impact.startsAt, preview.impact.after], [
    "2026-12-13T15:30:00.000Z", "2026-12-13T16:30:00.000Z", "scheduled",
  ]);
  const leadDay = update("maintenance_lead", "lead_24h", 1);
  const updating = await f.preview(leadDay);
  f.advance(30_001);
  await ok(await f.apply(leadDay, updating.requestId));
  await closed(await f.apply(input, preview.requestId, noticeRole), 409);
  assert.equal(await f.db.serviceNotice.count(), 0);

  const fresh = await f.preview(input, noticeRole);
  assert.deepEqual([fresh.impact.visibleFrom, fresh.impact.after], [null, "upcoming"]);
  f.advance(2000);
  const applied = await ok(await f.apply(input, fresh.requestId, noticeRole));
  const published = await f.db.serviceNotice.findFirstOrThrow();
  assert.equal(published.visibleFrom.toISOString(), applied.appliedAt);
  assert.equal(published.startsAt.toISOString(), startsAt.toISOString());
  assert.equal((await f.readNotices("upcoming", noticeRole)).total, 1);

  const restoreInput = restore("maintenance_lead", 2);
  const restoring = await f.preview(restoreInput);
  f.advance(30_001);
  await ok(await f.apply(restoreInput, restoring.requestId));
  const fixed = await f.db.serviceNotice.findUniqueOrThrow({ where: { id: published.id } });
  assert.equal(fixed.visibleFrom.toISOString(), applied.appliedAt);
  const next = publish({
    kind: "maintenance", surface: "devices", startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
  });
  const nextPreview = await f.preview(next, noticeRole);
  assert.equal(nextPreview.impact.visibleFrom, "2026-12-13T15:30:00.000Z");
  await ok(await f.apply(next, nextPreview.requestId, noticeRole));
  const upcoming = (await f.readNotices("scheduled", noticeRole)).entries[0];
  assert.equal(upcoming.state, "scheduled");

  await f.time(plus(startsAt, -1));
  const cancel = close("notice_cancel", published.id);
  const cancels = await f.preview(cancel, noticeRole);
  assert.equal(cancels.impact.before, "upcoming");
  const beforeStep = (await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.ids[1] } })).lastStep;
  await f.time(startsAt);
  await closed(await f.apply(cancel, cancels.requestId, noticeRole), 409);
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.ids[1] } })).lastStep, beforeStep);

  const earlyEnd = close("notice_end", published.id);
  const ending = await f.preview(earlyEnd, noticeRole);
  await ok(await f.apply(earlyEnd, ending.requestId, noticeRole));
  const finished = (await f.readNotices("ended", noticeRole)).entries[0];
  assert.deepEqual([finished.state, finished.createdBy, finished.closedBy, finished.closedAt],
    ["ended", f.ids[1], f.ids[1], startsAt.toISOString()]);
  await f.time(endsAt);
  assert.deepEqual((await f.readNotices("all", noticeRole)).entries.map((item: { state: string }) => item.state).sort(), ["ended", "expired"]);
});

it("rejects invalid notice copy and conflicting surfaces and allows adjacent and closed windows", async t => {
  const f = await fixture(t);
  const secondActor = await f.operator([notices]);
  for (const invalid of [
    { title: "Only e.g. example.com belongs here" }, { title: "192.0.2.1 address" },
    { message: "https://example.com" }, { message: "Pause\nnow" }, { title: " 안내" }, { title: "12345" },
    { message: "Read user@example.com" }, { message: "<b>Unsafe tags</b>" },
    { startsAt: "2026-12-13T15:00:00+09:00" }, { endsAt: "2026-12-13T15:00:00Z" }, { surface: "other" },
  ]) await closed(await f.send("changes/preview", publish(invalid)), 400);
  await closed(await f.send("changes/preview", { ...publish(), reasonCode: "planned_maintenance" }), 400);
  await closed(await f.send("changes/preview", publish({ endsAt: plus(base, 30 * day + 1).toISOString() })), 409);
  await closed(await f.send("changes/preview", publish({ startsAt: base.toISOString() })), 409);

  const startsAt = plus(base, hour);
  const endsAt = plus(base, 2 * hour);
  const first = publish({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), surface: "projects" });
  const second = publish({ ...first.intent, surface: "devices" });
  const both = publish({ ...first.intent, surface: "both" });
  const firstTicket = await f.preview(first);
  const competing = await f.preview(both, secondActor);
  await ok(await f.apply(first, firstTicket.requestId));
  await closed(await f.apply(both, competing.requestId, secondActor), 409);
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.ids[1] } })).lastStep, -1);
  const independent = await f.preview(second, secondActor);
  await ok(await f.apply(second, independent.requestId, secondActor));
  const adjacent = publish({ surface: "both", startsAt: endsAt.toISOString(), endsAt: plus(endsAt, hour).toISOString() });
  assert.equal((await f.preview(adjacent)).impact.affected, 2);
  await closed(await f.send("changes/preview", both), 409);

  const projectNotice = await f.db.serviceNotice.findFirstOrThrow({ where: { surface: "projects" } });
  const cancel = close("notice_cancel", projectNotice.id);
  const cancellation = await f.preview(cancel, secondActor);
  f.advance(30_001);
  await ok(await f.apply(cancel, cancellation.requestId, secondActor));
  const closedNotice = (await f.readNotices("cancelled")).entries[0];
  assert.deepEqual([closedNotice.createdBy, closedNotice.closedBy, closedNotice.state], [f.first, f.ids[1], "cancelled"]);
  assert.equal((await f.preview(first)).impact.after, "scheduled");
  await closed(await f.send("changes/preview", close("notice_cancel", projectNotice.id)), 409);
});

it("distinguishes explicit defaults from absent values and requires the actual revision for restore and ABA", async t => {
  const f = await fixture(t);
  const secondActor = await f.operator([settings]);
  const initial = await f.readSettings(secondActor);
  assert.deepEqual(initial.settings, [
    { key: "project_guide", defaultValue: "guide_off", value: "guide_off", previousValue: null, revision: 0, updatedAt: null },
    { key: "maintenance_lead", defaultValue: "lead_at_start", value: "lead_at_start", previousValue: null, revision: 0, updatedAt: null },
  ]);
  await closed(await f.send("changes/preview", restore("project_guide", 0)), 409);
  await closed(await f.send("changes/preview", update("project_guide", "guide_off", 0)), 409);
  await closed(await f.send("changes/preview", update("project_guide", "lead_24h", 0)), 400);
  await closed(await f.send("changes/preview", update("unregistered", "guide_on", 0)), 400);
  const invalidRestore = { ...restore("project_guide", 0), intent: { ...restore("project_guide", 0).intent, value: "guide_on" } };
  await closed(await f.send("changes/preview", invalidRestore), 400);

  const turnOn = update("project_guide", "guide_on", 0);
  const old = await f.preview(turnOn, secondActor);
  const first = await f.preview(turnOn);
  assert.deepEqual(first.impact, { kind: "setting", key: "project_guide", before: "guide_off", after: "guide_on", revision: 0, affected: 1 });
  await ok(await f.apply(turnOn, first.requestId));
  const turnOff = restore("project_guide", 1);
  const second = await f.preview(turnOff);
  f.advance(31_000);
  await ok(await f.apply(turnOff, second.requestId));
  const explicitDefault = (await f.readSettings(secondActor)).settings[0];
  assert.deepEqual([explicitDefault.value, explicitDefault.previousValue, explicitDefault.revision], ["guide_off", "guide_on", 2]);
  await closed(await f.apply(turnOn, old.requestId, secondActor), 409);
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.ids[1] } })).lastStep, -1);
  const reapply = restore("project_guide", 2);
  const third = await f.preview(reapply, secondActor);
  assert.deepEqual(third.impact, { kind: "setting", key: "project_guide", before: "guide_off", after: "guide_on", revision: 2, affected: 1 });
  const applied = await ok(await f.apply(reapply, third.requestId, secondActor));
  assert.equal((await ok(await f.apply(reapply, third.requestId, secondActor, f.otp().wrong))).replayed, true);

  const list = await f.readSettings(secondActor, 1_000_000);
  assert.deepEqual([list.page, list.total], [1, 3]);
  assert.deepEqual(Object.keys(list.entries[0]).sort(), ["action", "after", "at", "before", "key", "operatorId", "reasonCode"]);
  assert.deepEqual(list.entries.map((entry: { action: string; before: string; after: string }) =>
    [entry.action, entry.before, entry.after]).sort(), [
    ["setting_restore", "guide_off", "guide_on"], ["setting_restore", "guide_on", "guide_off"], ["setting_update", "guide_off", "guide_on"],
  ]);
  assert.equal(list.entries.some((entry: { operatorId: number; at: string }) => entry.operatorId === f.ids[1] && entry.at === applied.appliedAt), true);
  assert.deepEqual([list.settings[0].value, list.settings[0].previousValue, list.settings[0].revision], ["guide_on", "guide_off", 3]);
});

it("rolls back the setting, confirmation and OTP while audit writes fail and recovers the same request", async t => {
  const f = await fixture(t);
  const intent = update("project_guide", "guide_on", 0);
  const preview = await f.preview(intent);
  const otp = f.otp();
  await closed(await f.apply(intent, preview.requestId, f.token, otp.wrong), 422);
  const trigger = "test_guidance_audit_" + f.first;
  await f.db.$executeRawUnsafe(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'test guidance audit blocked';
    END;
  $$`);
  try {
    await f.db.$executeRawUnsafe(`CREATE TRIGGER ${trigger} BEFORE INSERT ON "AdminAccessLog"
      FOR EACH ROW WHEN (NEW.action = 'changes/apply' AND NEW."operatorId" = ${f.first}) EXECUTE FUNCTION ${trigger}()`);
    await closed(await f.apply(intent, preview.requestId), 503);
    assert.equal(await f.db.serviceDisplaySetting.count(), 0);
    const saved = await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.first } });
    assert.deepEqual([saved.lastStep, saved.failures], [-1, 1]);
    assert.equal((await ok(await f.send("changes/status", { requestId: preview.requestId }))).state, "prepared");
  } finally {
    await f.db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${trigger} ON "AdminAccessLog"`);
    await f.db.$executeRawUnsafe(`DROP FUNCTION ${trigger}()`);
  }
  const applied = await ok(await f.apply(intent, preview.requestId));
  assert.deepEqual([applied.state, applied.replayed], ["applied", false]);
  assert.equal((await f.readSettings()).settings[0].revision, 1);
});

function concurrentRow(actor: number, surface: ServiceNoticeSurface, startsAt: Date, endsAt: Date) {
  return {
    id: randomUUID(), kind: "announcement" as const, surface, title: "Synthetic concurrent update", message: "The competing fixture remains visible.",
    visibleFrom: startsAt, startsAt, endsAt, createdAt: base, createdBy: actor,
  };
}

it("preserves an independent winning notice and existing OTP failures when the database rejects a later competing insertion", async t => {
  const f = await fixture(t);
  const colleague = await f.operator([notices, settings]);
  const initialSetting = update("project_guide", "guide_on", 0);
  const setup = await f.preview(initialSetting, colleague);
  await ok(await f.apply(initialSetting, setup.requestId, colleague));
  const start = plus(base, hour);
  const end = plus(base, 2 * hour);
  const body = publish({ surface: "both", startsAt: start.toISOString(), endsAt: end.toISOString() });
  const preview = await f.preview(body);
  const otp = f.otp();
  await closed(await f.apply(body, preview.requestId, f.token, otp.wrong), 422);

  const gate = checkpoint(4000);
  const underlying = f.db.$extends({
    query: { serviceNotice: { async createMany({ args, query }) {
      await gate.hook();
      return query(args);
    } } },
  }) as unknown as PrismaClient;
  const competing = concurrentRow(f.ids[1], "devices", start, end);
  const nonce = randomUUID();
  const signed = f.request("changes/apply", { ...body, requestId: preview.requestId, confirmed: true, otp: otp.valid }, f.token, nonce);
  const reusedNonce = signed.clone();
  const applying = serveAdmin(signed, f.timed(underlying));
  try {
    await gate.entered();
    await f.parallel.serviceNotice.create({ data: competing });
  } finally {
    gate.release();
    await applying;
  }
  await closed(await applying, 409);
  await closed(await serveAdmin(reusedNonce, f.timed(f.db)), 403);
  const stored = await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: f.first } });
  assert.deepEqual([stored.lastStep, stored.failures, stored.retryAt], [-1, 1, null]);
  assert.equal((await ok(await f.send("changes/status", { requestId: preview.requestId }))).state, "conflict");
  assert.equal(await f.db.adminAccessLog.count({ where: { requestId: nonce, status: 409, changeAction: "notice_publish" } }), 1);
  assert.equal(await f.db.serviceNotice.count(), 1);
  assert.equal((await f.db.serviceNotice.findUniqueOrThrow({ where: { id: competing.id } })).closedAt, null);
  assert.equal((await f.readSettings(colleague)).settings[0].value, "guide_on");
});

it("enforces each shared surface at the database boundary during concurrent writes", async t => {
  const f = await fixture(t);
  const start = plus(base, 60_000);
  const end = plus(start, 60_000);
  const first = concurrentRow(f.first, "projects", start, end);
  const second = concurrentRow(f.ids[1], "both", start, end);
  const result = await Promise.all([
    f.db.serviceNotice.createMany({ data: first, skipDuplicates: true }),
    f.parallel.serviceNotice.createMany({ data: second, skipDuplicates: true }),
  ]);
  assert.deepEqual(result.map(item => item.count).sort(), [0, 1]);
  const winner = await f.db.serviceNotice.findFirstOrThrow();
  const sameSurface = concurrentRow(f.ids[2], "projects", start, end);
  assert.equal((await f.db.serviceNotice.createMany({ data: sameSurface, skipDuplicates: true })).count, 0);

  const boundary = concurrentRow(f.ids[2], "both", end, plus(end, 60_000));
  assert.equal((await f.db.serviceNotice.createMany({ data: boundary, skipDuplicates: true })).count, 1);
  await f.db.serviceNotice.update({ where: { id: winner.id }, data: { closedAt: base, closedBy: f.first, closure: "cancelled" } });
  assert.equal((await f.db.serviceNotice.createMany({ data: sameSurface, skipDuplicates: true })).count, 1);
});
