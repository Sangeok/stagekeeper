import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { encode } from "@auth/core/jwt";
import type { PrismaClient, User } from "../../../src/generated/prisma/client";
import { serveAdmin } from "../../../src/server/admin/handler";
import { findUserTokenByHash, newToken } from "../../../src/server/tokens/api";
import { connections, testDatabaseUrl } from "./support";

const origin = "http://127.0.0.1:54738";
const base = new Date("2026-12-13T03:00:00.000Z");
const minute = 60_000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const addTime = (timestamp: Date, ms: number) => new Date(timestamp.getTime() + ms);

function code(secret: Buffer, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

type Envelope = {
  session?: string;
  signatureRealm?: string;
  signatureOrigin?: string;
  signaturePath?: string;
  method?: string;
  at?: number;
  host?: string;
  raw?: string;
  signedRaw?: string;
  query?: string;
  cookie?: string;
  authorization?: string;
  length?: number;
  proof?: boolean;
};

async function fixture(t: TestContext) {
  const pool = connections(1);
  const [db] = pool.all;
  const previous = process.env;
  const pair = generateKeyPairSync("ed25519");
  const keys: Record<string, string> = {};
  const actors: number[] = [];
  const users: string[] = [];
  const nonces: string[] = [];
  let nextId = randomInt(1_400_000_000, 1_519_999_000);
  let now = base;
  const timed = db.$extends({ query: { async $queryRaw({ args, query }) {
    if (JSON.stringify(args).includes("clock_timestamp")) return [{ now }];
    return query(args);
  } } }) as unknown as PrismaClient;
  process.env = {
    ...previous, DATABASE_URL: testDatabaseUrl(), ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin, HARNESS_PUBLIC_URL: origin,
    ADMIN_VERIFY_KEY: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_LOCAL_ACTIONS: "operator_register,member_sessions_end,member_restrict,notice_publish,setting_update",
    STAGEKEEPER_LOCAL_GUIDANCE: "1", ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
  };
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  delete process.env.ADMIN_LOCAL_RETENTION;
  delete process.env.ADMIN_LOCAL_DELETE_MEMBER_REFS;
  delete process.env.STAGEKEEPER_LOCAL_OPERATIONS;
  t.after(async () => {
    process.env = previous;
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: nonces } } });
      await db.adminNonce.deleteMany({ where: { id: { in: nonces } } });
      await db.adminChangeTicket.deleteMany({ where: { operatorId: { in: actors } } });
      await db.adminOperator.deleteMany({ where: { githubId: { in: actors } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await pool.disconnect();
    }
  });

  function ownArtifacts(id: number, key: Buffer) {
    keys[id] = key.toString("hex");
    process.env.ADMIN_OTP_KEYS = JSON.stringify(keys);
    process.env.ADMIN_LOCAL_OPERATOR_IDS = actors.join(",");
  }

  async function member(input: { githubId?: number } = {}) {
    const row = await db.user.create({ data: {
      githubId: input.githubId ?? -(nextId++), login: "sample-" + randomUUID(),
      createdAt: addTime(base, -5 * 24 * 60 * minute),
    } });
    users.push(row.id);
    return row;
  }

  async function addSession(id: number, expiresAt = addTime(now, 8 * 60 * minute)) {
    const session = randomBytes(32).toString("base64url");
    await db.adminSession.create({ data: { digest: hash(session), operatorId: id, verified: true, touchedAt: now, expiresAt } });
    return session;
  }

  async function operator(permissions: string[], options: { id?: number; active?: boolean; enrolled?: boolean } = {}) {
    const id = options.id ?? nextId++;
    await db.adminOperator.create({ data: { githubId: id, active: options.active ?? true, permissions } });
    actors.push(id);
    const key = randomBytes(20);
    ownArtifacts(id, key);
    const session = options.enrolled === false ? "" : await addSession(id);
    return { id, session, otp: () => code(key, Math.floor(now.getTime() / 30_000)) };
  }

  async function project(owner: User) {
    const fixture = randomUUID();
    return db.project.create({ data: {
      ownerUserId: owner.id, name: "private-name-" + fixture, slug: fixture,
      repoOwner: "private-owner-" + fixture, repo: "private-repo-" + fixture, branch: "main", available: true,
    } });
  }

  function request(op: string, input?: unknown, options: Envelope = {}) {
    const path = "/api/admin/v1/" + op;
    const method = options.method ?? (op === "access" ? "GET" : "POST");
    const raw = method === "GET" ? "" : options.raw ?? JSON.stringify(input ?? {});
    const timestamp = String(options.at ?? Date.now());
    const nonce = randomUUID();
    const session = options.session ?? "";
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", options.signatureRealm ?? "local", options.signatureOrigin ?? origin, method,
      options.signaturePath ?? path, timestamp, nonce, hash(session), hash(options.signedRaw ?? raw),
    ].join("\n")), pair.privateKey).toString("base64url");
    nonces.push(nonce);
    const headers = new Headers({ host: options.host ?? new URL(origin).host, "x-admin-time": timestamp, "x-admin-nonce": nonce });
    if (options.proof !== false) headers.set("x-admin-proof", proof);
    if (session) headers.set("x-admin-session", session);
    if (options.cookie) headers.set("cookie", options.cookie);
    if (options.authorization) headers.set("authorization", options.authorization);
    if (options.length !== undefined) headers.set("content-length", String(options.length));
    return { nonce, request: new Request(origin + path + (options.query ?? ""), { method, body: method === "GET" ? undefined : raw, headers }) };
  }

  const send = (op: string, input?: unknown, options?: Envelope) => serveAdmin(request(op, input, options).request, timed);
  const time = (stamp: Date) => { now = stamp; };
  const nextMemberId = () => nextId++;
  const memberScope = (id: string) => { process.env.ADMIN_LOCAL_MEMBER_REFS = id; };
  return { db, timed, member, project, operator, addSession, request, send, time, memberScope, nextMemberId };
}

async function decision(response: Response, expected: number, context: string) {
  assert.equal(response.status, expected, context);
  assert.equal(response.headers.get("cache-control"), "private, no-store", context);
  if (expected !== 200) assert.equal((await response.text()).length, 0, context);
}

async function access(response: Response, permissions: string[]) {
  await decision(response, 200, "v1 access");
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ["asOf", "permissions", "version"]);
  assert.equal(body.version, 1);
  assert.equal(new Date(body.asOf).toISOString(), body.asOf);
  assert.deepEqual(body.permissions, permissions);
}

it("keeps member authentication and pending or expired operator enrollment outside the active administrative session", async t => {
  const f = await fixture(t);
  const linkedId = f.nextMemberId();
  const member = await f.member({ githubId: linkedId });
  const inactive = await f.operator(["members.list"], { active: false, enrolled: false });
  const before = await f.db.user.findUniqueOrThrow({ where: { id: member.id } });
  await decision(await f.send("session/begin", { githubId: linkedId }), 403, "member without operator registration");
  await decision(await f.send("session/begin", { githubId: inactive.id }), 403, "inactive registration");
  assert.equal(await f.db.adminSession.count({ where: { operatorId: { in: [linkedId, inactive.id] } } }), 0);

  const userToken = newToken();
  const device = await f.db.userToken.create({ data: { userId: member.id, label: "synthetic device", hash: userToken.hash, deviceOs: "macos" } });
  const webSecret = randomBytes(32).toString("base64url");
  process.env.AUTH_SECRET = webSecret;
  const web = await encode({
    token: { uid: member.id, webSessionVersion: 0, restricted: false },
    secret: webSecret, salt: "authjs.session-token",
  });
  await decision(await f.send("access", undefined, { cookie: "authjs.session-token=" + web }), 401, "ordinary web cookie");
  await decision(await f.send("access", undefined, { session: web }), 401, "ordinary web JWT impersonation");
  await decision(await f.send("access", undefined, { authorization: "Bearer " + userToken.plain }), 401, "ordinary device bearer");
  await decision(await f.send("access", undefined, { session: userToken.plain }), 401, "ordinary device value as session");
  assert.equal((await findUserTokenByHash(userToken.hash, f.db))?.id === device.id, true);
  assert.deepEqual(await f.db.user.findUniqueOrThrow({ where: { id: member.id } }), before);

  const operator = await f.operator(["members.list"], { id: linkedId, enrolled: false });
  const open = async () => {
    const response = await f.send("session/begin", { githubId: operator.id });
    await decision(response, 200, "enrolled identity starts a pending challenge");
    const value = await response.json();
    assert.deepEqual(Object.keys(value), ["challenge"]);
    return value.challenge as string;
  };
  const first = await open();
  for (const [op, input] of [["access", undefined], ["members/search", {}], ["changes/status", { requestId: randomUUID() }]] as const) {
    await decision(await f.send(op, input, { session: first }), 401, "pending challenge cannot authorize " + op);
  }
  assert.equal(await f.db.adminSession.count({ where: { operatorId: operator.id, verified: true } }), 0);
  const second = await open();
  await decision(await f.send("session/verify", { challenge: first, otp: operator.otp() }), 401, "superseded challenge");
  f.time(addTime(base, 5 * minute));
  await decision(await f.send("session/verify", { challenge: second, otp: operator.otp() }), 401, "challenge at expiry");
  const third = await open();
  const renamed = await f.db.user.update({ where: { id: member.id }, data: { login: "renamed-" + randomUUID() } });
  const verification = await f.send("session/verify", { challenge: third, otp: operator.otp() });
  await decision(verification, 200, "issued challenge survives an independent member rename");
  const { session } = await verification.json();
  assert.equal(typeof session, "string");
  assert.equal(session === third, false);
  await access(await f.send("access", undefined, { session }), ["members.list"]);
  await decision(await f.send("session/verify", { challenge: third, otp: operator.otp() }), 401, "consumed challenge");
  assert.deepEqual(await f.db.user.findUniqueOrThrow({ where: { id: member.id } }), renamed);
  assert.equal(await f.db.user.count({ where: { githubId: operator.id } }), 1);
});

it("rejects mismatched or stale signed transport and enforces the actual UTF-8 body limit independently of session authorization", async t => {
  const f = await fixture(t);
  const actor = await f.operator(["members.list"]);
  const member = await f.member();
  const search = { search: { by: "login", value: member.login } };
  const configurations: Array<[string, Envelope]> = [
    ["missing service proof", { proof: false }],
    ["signed different environment", { signatureRealm: "preview" }],
    ["signed different audience", { signatureOrigin: "http://127.0.0.1:49121" }],
    ["wrong request host", { host: "localhost:54738" }],
    ["different signed operation", { signaturePath: "/api/admin/v1/members/detail" }],
    ["unapproved query forwarding", { query: "?scope=all" }],
    ["expired timestamp", { at: Date.now() - 31_000 }],
    ["future timestamp", { at: Date.now() + 31_000 }],
    ["tampered request body", { signedRaw: JSON.stringify({ page: 2 }) }],
  ];
  for (const [label, options] of configurations) {
    const signed = f.request("members/search", search, { session: actor.session, ...options });
    await decision(await serveAdmin(signed.request, f.timed), 403, label);
    assert.equal(await f.db.adminNonce.count({ where: { id: signed.nonce } }), 0, label);
    assert.equal(await f.db.adminAccessLog.count({ where: { requestId: signed.nonce } }), 0, label);
  }

  await decision(await f.send("members/search", search), 401, "signed service without operator session");
  await decision(await f.send("access", undefined, { session: actor.session, method: "POST" }), 404, "unregistered method");
  await decision(await f.send("members/unknown", {}, { session: actor.session }), 404, "unregistered operation");
  await decision(await f.send("members/search", { ...search, version: 2 }, { session: actor.session }), 400, "unregistered request field");
  const body = JSON.stringify(search);
  await decision(await f.send("members/search", search, { session: actor.session, length: 8193 }), 413, "declared byte limit");
  const oversized = JSON.stringify({ search: { by: "login", value: "가".repeat(2740) } });
  assert.equal(oversized.length < 8192 && Buffer.byteLength(oversized) > 8192, true);
  await decision(await f.send("members/search", undefined, { session: actor.session, raw: oversized, length: 100 }), 413, "actual UTF-8 byte limit");
  const atLimit = await f.send("members/search", undefined, { session: actor.session, raw: body.padEnd(8192, " ") });
  await decision(atLimit, 200, "exact byte limit");
  const result = await atLimit.json();
  assert.equal(result.version, 1);
  assert.equal(result.total, 1);
  assert.equal(result.items[0].memberRef === member.id, true);

  process.env.VERCEL_ENV = "preview";
  await decision(await f.send("access", undefined, { session: actor.session }), 403, "hosting and signed realm mismatch");
  delete process.env.VERCEL_ENV;
  await access(await f.send("access", undefined, { session: actor.session }), ["members.list"]);
});

const memberRead = ["members.list", "members.read"];
const support = [...memberRead, "members.projects", "projects.read", "members.milestones", "pipelines.read"];
const accountManagement = [
  ...support, "members.history", "members.device.revoke", "members.sessions.end", "members.plan", "members.restrict", "members.restore",
];
const analyst = ["analytics.read", "pipelines.metrics"];
const allPermissions = [
  ...accountManagement, ...analyst, "billing.metrics", "members.billing", "operations.read", "audit.read",
  "operators.manage", "members.delete", "operations.notices", "operations.settings",
];
const endSessions = (memberRef: string) => ({ intent: { action: "member_sessions_end", memberRef }, reasonCode: "security" });
const changeDisplay = { intent: { action: "setting_update", key: "project_guide", value: "guide_on", revision: 0 }, reasonCode: "display_change" };

it("authorizes the v1 read and preview routes only for the intended support, aggregate and management roles", async t => {
  const f = await fixture(t);
  const owner = await f.member();
  const outsider = await f.member();
  const project = await f.project(owner);
  f.memberScope(owner.id);
  const target = { memberRef: owner.id };
  const search = { search: { by: "login", value: owner.login } };
  const period = { from: "2026-12-10", until: "2026-12-13" };
  const roles = [
    ["support", support], ["analyst", analyst], ["billing", ["billing.metrics"]],
    ["observer", ["operations.read"]], ["billing-support", [...memberRead, "members.billing"]],
    ["account-manager", accountManagement], ["auditor", ["audit.read"]], ["operator-manager", ["operators.manage"]],
    ["notice-publisher", ["operations.notices"]], ["display-manager", ["operations.settings"]],
    ["unrecognized", ["admins", "members.profile.export", "operations.future"]],
    ["admin", allPermissions],
  ] as const;
  const reads: Array<[string, unknown, readonly string[]]> = [
    ["members/search", search, ["support", "billing-support", "account-manager"]],
    ["members/detail", { ...target, tab: "overview" }, ["support", "billing-support", "account-manager"]],
    ["members/milestones", { ...target, reasonCode: "execution_support" }, ["support", "account-manager"]],
    ["members/projects", target, ["support", "account-manager"]],
    ["members/project", { ...target, supportId: project.id }, ["support", "account-manager"]],
    ["members/runs", { ...target, supportId: project.id, reasonCode: "execution_support" }, ["support", "account-manager"]],
    ["members/billing", { ...target, reasonCode: "payment_support", page: 1 }, ["billing-support"]],
    ["members/history", { ...target, reasonCode: "change_review", page: 1 }, ["account-manager"]],
    ["members/controls", { ...target, page: 1 }, ["account-manager"]],
    ["metrics/pipelines", period, ["analyst"]],
    ["metrics/analytics", period, ["analyst"]],
    ["metrics/dashboard", { ...period, compare: "none" }, ["analyst"]],
    ["metrics/projects", period, ["analyst"]],
    ["metrics/billing", period, ["billing"]],
    ["metrics/operations", period, ["observer"]],
    ["settings/operators", { page: 1 }, ["operator-manager"]],
    ["settings/audit", { filter: "changes", page: 1 }, ["auditor"]],
    ["settings/retention", {}, ["auditor"]],
    ["operations/notices", { filter: "all", page: 1 }, ["notice-publisher"]],
    ["operations/settings", { page: 1 }, ["display-manager"]],
  ];
  const publication = {
    intent: {
      action: "notice_publish", kind: "announcement", surface: "projects", startsAt: null, endsAt: addTime(base, 120 * minute).toISOString(),
      title: "Synthetic service notice", message: "The fixture service is available.",
    },
    reasonCode: "service_update",
  };
  const previews: Array<[unknown, readonly string[]]> = [
    [endSessions(owner.id), ["account-manager"]],
    [changeDisplay, ["display-manager"]],
    [publication, ["notice-publisher"]],
  ];

  for (const [role, stored] of roles) {
    const actor = await f.operator([...stored]);
    const own = { session: actor.session };
    await access(await f.send("access", undefined, own), role === "unrecognized" ? [] : [...stored]);
    for (const [op, input, eligible] of reads) {
      const allowed = role === "admin" || eligible.includes(role);
      const response = await f.send(op, input, own);
      await decision(response, allowed ? 200 : 403, role + " / " + op);
      if (allowed) {
        const body = await response.json();
        assert.equal(body.version, 1, role + " / " + op);
        if (op.startsWith("metrics/") || op === "settings/audit" || op === "settings/retention") {
          const payload = JSON.stringify(body);
          assert.equal([owner.id, outsider.id, owner.login, project.id, project.repoOwner, project.repo, actor.session]
            .some(value => payload.includes(value)), false, role + " / " + op);
        }
      }
    }
    for (const [input, eligible] of previews) {
      await decision(await f.send("changes/preview", input, own), role === "admin" || eligible.includes(role) ? 200 : 403, role + " / preview");
    }
    const fabricatedDeletion = {
      intent: { action: "member_delete", memberRef: owner.id, confirmGithubId: actor.id, verification: randomBytes(32).toString("base64url") },
      reasonCode: "verified_request",
    };
    await decision(await f.send("changes/preview", fabricatedDeletion, own), 403, role + " / deletion without independent scope");
  }

  const supportActor = await f.operator(support);
  const own = { session: supportActor.session };
  await decision(await f.send("members/project", { memberRef: outsider.id, supportId: project.id }, own), 404, "other member with a valid project ID");
  await decision(await f.send("members/milestones", { ...target, reasonCode: "change_review" }, own), 400, "history purpose cannot authorize milestones");
  await decision(await f.send("members/search", { ...search, role: "admin" }, own), 400, "role claim in request body rejected");
  const auditActor = await f.operator(["audit.read"]);
  await decision(await f.send("retention/prune", {}, { session: auditActor.session }), 404, "no signed web pruning entry");
  const calls = await f.db.adminChangeTicket.count({ where: { targetMemberId: owner.id } });
  assert.equal(calls, 2);
  assert.equal(await f.db.serviceNotice.count(), 0);
  assert.equal(await f.db.serviceDisplaySetting.count(), 0);
  assert.deepEqual(await f.db.user.findUniqueOrThrow({ where: { id: owner.id } }), owner);
});

it("requires current action authority and the originating active session for an already prepared member or display change", async t => {
  const f = await fixture(t);
  const member = await f.member();
  f.memberScope(member.id);
  const actor = await f.operator([...memberRead, "members.sessions.end", "operations.settings"]);
  const own = { session: actor.session };
  const accountIntent = endSessions(member.id);
  async function prepare(intent: object) {
    const response = await f.send("changes/preview", intent, own);
    await decision(response, 200, "original operator scope allows preview");
    return (await response.json()).requestId as string;
  }
  const memberId = await prepare(accountIntent);
  const displayId = await prepare(changeDisplay);
  const apply = (intent: object, requestId: string, options = own) => f.send("changes/apply", {
    ...intent, requestId, confirmed: true, otp: actor.otp(),
  }, options);
  const status = (requestId: string, options = own) => f.send("changes/status", { requestId }, options);
  await f.db.adminOperator.update({ where: { githubId: actor.id }, data: { permissions: [...memberRead, "operations.settings"] } });
  await decision(await apply(accountIntent, memberId), 403, "member authority withheld after preview");
  await decision(await status(memberId), 403, "result requires the original action authority");
  await decision(await status(displayId), 200, "unchanged display authority independently works");
  const replacement = await f.addSession(actor.id);
  await decision(await f.send("session/end", {}, own), 200, "end the originating session");
  await decision(await apply(changeDisplay, displayId), 401, "ended session cannot approve");
  await decision(await status(displayId, { session: replacement }), 404, "new session cannot rediscover a prior approval");
  await decision(await apply(changeDisplay, displayId, { session: replacement }), 404, "new session cannot reuse a prior approval");

  const idle = await f.addSession(actor.id);
  const absolute = await f.addSession(actor.id, addTime(base, 30 * minute));
  await f.db.adminSession.update({ where: { digest: hash(absolute) }, data: { touchedAt: addTime(base, 29 * minute) } });
  f.time(addTime(base, 30 * minute));
  await decision(await f.send("access", undefined, { session: idle }), 401, "exact idle boundary");
  await decision(await f.send("access", undefined, { session: absolute }), 401, "exact absolute boundary even when recently used");
  const tickets = await f.db.adminChangeTicket.findMany({ where: { id: { in: [memberId, displayId] } }, select: { state: true, appliedAt: true } });
  assert.deepEqual(tickets, [{ state: "prepared", appliedAt: null }, { state: "prepared", appliedAt: null }]);
  assert.equal((await f.db.adminOperator.findUniqueOrThrow({ where: { githubId: actor.id } })).lastStep, -1);
  assert.deepEqual(await f.db.user.findUniqueOrThrow({ where: { id: member.id } }), member);
  assert.equal(await f.db.serviceDisplaySetting.count(), 0);
});
