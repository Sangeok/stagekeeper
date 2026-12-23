import { it } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, sign, randomBytes, randomInt, randomUUID } from "node:crypto";
import { POST } from "../../../src/app/api/admin/v1/[...operation]/route";
import { connections, seedPipelineVersion } from "./support";

it("operator login, scoped reads, audit and revocation stay isolated from users", async () => {
  const pool = connections(1);
  const db = pool.all[0];
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = randomBytes(20),
    operatorId = randomInt(500000000, 600000000);
  const origin = "http://127.0.0.1:3901";
  const login = "fixture-" + randomUUID();
  const inserted: string[] = [],
    requests: string[] = [];
  const saved = process.env;
  process.env = {
    ...saved,
    VERCEL_ENV: undefined,
    ADMIN_REALM: "local",
    ADMIN_SERVICE_ORIGIN: origin,
    ADMIN_VERIFY_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_OTP_KEYS: JSON.stringify({ [operatorId]: key.toString("hex") }),
  };
  let session = "";
  const hash = (data: string) => createHash("sha256").update(data).digest("hex");
  function call(op: string, body?: unknown) {
    const route = "/api/admin/v1/" + op,
      method = op === "access" ? "GET" : "POST";
    const raw = JSON.stringify(body) ?? "",
      nonce = randomUUID(),
      time = String(Date.now());
    const message = [
      "stagekeeper-admin-v1",
      "local",
      origin,
      method,
      route,
      time,
      nonce,
      hash(session),
      hash(raw),
    ].join("\n");
    const proof = sign(null, Buffer.from(message), privateKey).toString("base64url");
    requests.push(nonce);
    return new Request(origin + route, {
      method,
      headers: {
        host: new URL(origin).host,
        "x-admin-time": time,
        "x-admin-proof": proof,
        "x-admin-nonce": nonce,
        "x-admin-session": session,
      },
      body: method === "POST" ? raw : undefined,
    });
  }
  const send = (op: string, input?: unknown) => POST(call(op, input));
  try {
    const createBody = { githubId: operatorId };
    const denied = await send("session/begin", createBody);
    assert.equal(denied.status, 403);
    await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions: ["members.list"] } });
    const challengeRequest = call("session/begin", createBody);
    const replay = challengeRequest.clone();
    const challengeResponse = await POST(challengeRequest);
    assert.equal(challengeResponse.status, 200);
    const { challenge } = await challengeResponse.json();
    assert.equal((await POST(replay)).status, 403);
    assert.equal((await send("access")).status, 401);
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const hmac = createHmac("sha1", key).update(counter).digest();
    const otp = String((hmac.readUInt32BE(hmac[19] & 15) & 0x7fffffff) % 1000000).padStart(6, "0");
    const logged = await send("session/verify", { challenge, otp });
    assert.equal(logged.status, 200);
    session = (await logged.json()).session;
    assert.ok(session);
    assert.equal((await send("session/verify", { challenge, otp })).status, 401);
    const changed = call("members/search", {});
    changed.headers.set("x-admin-session", "invalid");
    assert.equal((await POST(changed)).status, 403);
    assert.deepEqual((await (await send("access")).json()).permissions, ["members.list"]);
    const member = await db.user.create({
      data: {
        login,
        githubId: operatorId + 1,
        createdAt: new Date("2026-12-01T15:00:00Z"),
        subscription: { create: { plan: "pro", source: "manual" } },
        usageWindowStartedAt: new Date(),
        usageRunCount: 100,
      },
    });
    inserted.push(member.id);
    const device = await db.userToken.create({
      data: { hash: randomUUID(), label: "hidden", userId: member.id, deviceOs: "macos" },
    });
    await db.userToken.createMany({
      data: [{ parentTokenId: device.id }, { revokedAt: new Date() }, { expiresAt: new Date(0) }].map((x) => ({
        ...x,
        hash: randomUUID(),
        label: "hidden",
        userId: member.id,
      })),
    });
    const project = await db.project.create({
      data: {
        ownerUserId: member.id,
        repoOwner: "hidden",
        repo: "hidden",
        slug: login,
        name: "hidden",
        branch: "main",
        available: false,
      },
    });
    const query = {
      search: { by: "login", value: login },
      filters: {
        registered: true,
        connected: true,
        limitReached: true,
        plan: "pro",
        source: "manual",
        joined: { from: "2026-12-02", until: "2026-12-03" },
      },
    };
    const search = await send("members/search", query);
    assert.equal(search.status, 200);
    const list = await search.json();
    assert.equal(list.total, 1);
    assert.equal(list.items[0].connectedCount, 1);
    assert.deepEqual(list.items[0].projects, { registered: 1, available: 0 });
    assert.equal(list.items[0].usage.percent, 100);
    assert(!JSON.stringify(list).includes("hidden"));
    assert.equal(
      (
        await (
          await send("members/search", { ...query, filters: { joined: { from: "2026-12-01", until: "2026-12-02" } } })
        ).json()
      ).total,
      0,
    );
    assert.equal((await send("members/search", { pageSize: 99 })).status, 400);
    for (const sort of [
      { by: "email", order: "desc" },
      { by: "usage", order: "unknown" },
    ]) {
      assert.equal((await send("members/search", { ...query, sort })).status, 400);
    }
    const extra = Array.from({ length: 22 }, (_, i) => ({
      id: randomUUID(),
      login: login + "-" + i,
      githubId: operatorId + 2 + i,
      createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, i)),
      usageRunCount: i === 19 ? 25 : i + 1,
      usageWindowStartedAt: i === 20 ? new Date(Date.now() + 3600000) : i === 21 ? new Date(0) : new Date(),
    }));
    await db.user.createMany({ data: extra });
    inserted.push(...extra.map((x) => x.id));
    await db.subscription.create({ data: { userId: extra[18].id, plan: "max" } });
    await db.project.createMany({
      data: [
        { ownerUserId: extra[0].id, available: true, disconnectedAt: null },
        { ownerUserId: extra[1].id, available: false, disconnectedAt: new Date() },
        { ownerUserId: extra[1].id, available: false, disconnectedAt: null },
      ].map((p, i) => ({
        ...p,
        repoOwner: "hidden",
        repo: "hidden",
        branch: "main",
        slug: login + "-" + i,
        name: "hidden",
      })),
    });
    const sorted = async (by: string, order: string, page = 1, filters = {}) => {
      const response = await send("members/search", { search: query.search, filters, sort: { by, order }, page });
      assert.equal(response.status, 200);
      const body = await response.json();
      return body.items.map((item: { memberRef: string }) => item.memberRef);
    };
    const ids = extra.map((x) => x.id);
    assert.deepEqual(await sorted("joinedAt", "asc", 2), [ids[20], ids[21], member.id]);
    assert.deepEqual(await sorted("joinedAt", "desc", 2), [ids[2], ids[1], ids[0]]);
    assert.deepEqual((await sorted("projects", "desc")).slice(0, 3), [ids[0], ids[1], member.id]);
    assert.deepEqual(await sorted("projects", "asc", 99), [member.id, ids[1], ids[0]]);
    const measured = [ids[21], ...ids.slice(0, 18)];
    for (const order of ["asc", "desc"]) {
      const ranked = [...(await sorted("usage", order)), ...(await sorted("usage", order, 2))];
      const capped = [member.id, ids[19]];
      const expected = order === "asc" ? [...measured, ...capped] : [...capped, ...measured.slice().reverse()];
      assert.deepEqual(ranked, [...expected, ids[20], ids[18]]);
    }
    assert.deepEqual(await sorted("usage", "asc", 1, { limitReached: false }), measured);
    assert.deepEqual(await sorted("usage", "desc", 1, query.filters), [member.id]);
    assert.deepEqual(await sorted("projects", "desc", 1, { connected: false, registered: true, source: "default" }), [
      ids[0],
      ids[1],
    ]);
    const target = { memberRef: member.id };
    const detail = { ...target, tab: "devices" };
    assert.equal((await send("members/detail", detail)).status, 403);
    const permit = (permissions: string[]) => db.adminOperator.update({ where: createBody, data: { permissions } });
    await permit(["members.list", "members.read"]);
    const devices = await (await send("members/detail", detail)).json();
    assert.equal(devices.devices.length, 1);
    assert(!JSON.stringify(devices).includes("hidden"));
    assert.equal((await send("members/detail", { ...target, tab: "projects" })).status, 403);
    const summaryPermissions = ["members.list", "members.read", "members.projects"];
    const child = { ...target, supportId: project.id };
    await permit(summaryPermissions);
    assert.equal((await send("members/detail", { ...target, tab: "projects" })).status, 200);
    for (const permissions of [summaryPermissions, ["members.list", "members.read", "projects.read"]]) {
      await permit(permissions);
      for (const operation of ["members/projects", "members/project"]) {
        const refused = await send(operation, child);
        assert.equal(refused.status, 403);
        assert.equal(await refused.text(), "");
      }
    }
    await permit([...summaryPermissions, "projects.read"]);
    const projectRows = async (input: unknown) => {
      const response = await send("members/projects", input);
      assert.equal(response.status, 200);
      return response.json();
    };
    const projectInfo = async (input: unknown) => {
      const response = await send("members/project", input);
      assert.equal(response.status, 200);
      return response.json();
    };
    assert.equal((await send("members/projects", {})).status, 400);
    assert.equal((await send("members/projects", { ...target, state: "any" })).status, 400);
    assert.equal((await send("members/project", target)).status, 400);
    assert.equal((await send("members/project", { ...child, memberRef: ids[0] })).status, 404);
    assert.equal((await projectRows({ ...child, memberRef: ids[0] })).total, 0);
    assert.equal((await projectRows({ memberRef: ids[2] })).total, 0);
    await db.workspace.create({
      data: { projectId: project.id, agent: "dev", wsId: "hidden", path: "hidden", verify: [], readOnly: [] },
    });
    const found = await projectRows({ ...child, state: "unselected" });
    assert.equal(found.items.length, 1);
    assert.equal(found.items[0].supportId, project.id);
    assert.equal(found.items[0].workspaceCount, 1);
    assert.equal(found.items[0].lastSyncedAt, null);
    assert.equal(found.summary.usage.limitReached, true);
    assert.equal(found.summary.limit, 5);
    assert(!JSON.stringify(found).includes("hidden"));
    assert.equal((await projectRows({ ...child, state: "selected" })).total, 0);
    const info = await projectInfo(child);
    assert.equal(info.action, "select");
    assert(!JSON.stringify(info).includes("hidden"));
    const second = { memberRef: ids[1] };
    const disconnected = await projectRows({ ...second, state: "disconnected" });
    assert.equal(disconnected.total, 1);
    assert.equal(disconnected.summary.registered, 2);
    assert.equal(disconnected.summary.connected, 1);
    assert.equal(disconnected.summary.available, 0);
    const removed = { ...second, supportId: disconnected.items[0].supportId };
    assert.equal((await projectInfo(removed)).action, "connection-full");
    const remaining = await projectRows({ ...second, state: "unselected" });
    const connected = { ...second, supportId: remaining.items[0].supportId };
    assert.equal((await projectInfo(connected)).action, "select");
    await db.project.update({ where: { id: connected.supportId }, data: { disconnectedAt: new Date() } });
    assert.equal((await projectInfo(removed)).action, "reconnect");
    const added = Array.from({ length: 20 }, (_, i) => ({
      id: randomUUID(),
      ownerUserId: ids[0],
      name: "hidden",
      repo: "hidden",
      branch: "hidden",
      repoOwner: "hidden",
      slug: login + "-extra-" + i,
      available: false,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    }));
    await db.project.createMany({ data: added });
    const first = await projectRows({ memberRef: ids[0] });
    const last = await projectRows({ memberRef: ids[0], page: 99 });
    assert.equal(first.total, 21);
    assert.equal(first.items.length, 20);
    assert.equal(last.page, 2);
    assert.equal(last.items.length, 1);
    assert.equal(
      last.items[0].supportId,
      added
        .map((r) => r.id)
        .sort()
        .at(-1),
    );
    assert.equal((await projectInfo({ memberRef: ids[0], supportId: last.items[0].supportId })).action, "replace");
    const auditProject = call("members/project", child);
    const nonce = auditProject.headers.get("x-admin-nonce");
    assert.ok(nonce);
    await db.adminAccessLog.create({ data: { requestId: nonce, action: "fixture", status: 200 } });
    const deniedAudit = await POST(auditProject);
    assert.equal(deniedAudit.status, 503);
    assert.equal(await deniedAudit.text(), "");
    await permit(summaryPermissions);
    assert.equal((await send("members/project", child)).status, 403);
    const withReason = { ...target, reasonCode: "execution_support" };
    assert.equal((await send("members/milestones", withReason)).status, 403);
    await permit(["members.list", "members.read", "members.milestones"]);
    assert.equal((await send("members/milestones", target)).status, 400);
    const history = await (await send("members/milestones", withReason)).json();
    assert.equal(history.milestones[0].result, "confirmed");
    assert.equal(history.milestones[1].result, "unknown");
    const logs = await db.adminAccessLog.findMany({ where: { operatorId, action: "members/milestones" } });
    assert.deepEqual(logs.map((l) => l.status).sort(), [200, 400, 403]);
    assert.equal(logs.find((l) => l.status === 200)?.reason, "execution_support");
    assert(!JSON.stringify(logs).includes(login));
    assert(!JSON.stringify(logs).includes(session));
    const projectId = project.id;
    const backlog = await db.backlogItem.create({
      data: { projectId, key: "A", title: "not-visible", source: "test", area: "dev" },
    });
    const item = await db.boardItem.create({
      data: { projectId, backlogItemId: backlog.id, agent: "dev", status: "done", reason: "test" },
    });
    const version = await seedPipelineVersion(db, {
      projectId,
      version: 1,
      nodes: ["implement"],
      gates: [],
      createdBy: "fixture",
    });
    const run = await db.pipelineRun.create({
      data: { versionId: version.id, boardItemId: item.id, node: "implement", closedAt: new Date() },
    });
    const closed = await (await send("members/milestones", withReason)).json();
    assert.equal(closed.milestones[3].result, "confirmed");
    assert.equal(closed.milestones[4].result, "unknown");
    assert.equal(closed.milestones[5].result, "not_applicable");
    await db.transitionEvent.create({
      data: { boardItemId: item.id, actor: "pipeline", to: "done", note: "pipeline-completed:" + run.id },
    });
    const completed = await (await send("members/milestones", withReason)).json();
    assert.equal(completed.milestones[4].result, "confirmed");
    assert(!JSON.stringify(completed).includes("not-visible"));
    await db.userToken.update({ where: { id: device.id }, data: { usageTrackingStartedAt: device.createdAt } });
    const withoutReceipt = await (await send("members/milestones", withReason)).json();
    assert.equal(withoutReceipt.milestones[1].result, "confirmed");
    assert.equal(withoutReceipt.milestones[1].at, device.createdAt.toISOString());
    const auditFailure = call("members/milestones", withReason);
    const requestId = auditFailure.headers.get("x-admin-nonce");
    assert.ok(requestId);
    await db.adminAccessLog.create({ data: { requestId, action: "fixture", status: 200 } });
    const blocked = await POST(auditFailure);
    assert.equal(blocked.status, 503);
    assert.equal(await blocked.text(), "");
    const newAttempt = await (await send("session/begin", createBody)).json();
    assert.equal((await send("session/verify", { challenge: newAttempt.challenge, otp })).status, 401);
    await permit([]);
    assert.deepEqual((await (await send("access")).json()).permissions, []);
    assert.equal((await send("members/search", query)).status, 403);
    assert.equal((await send("session/end", {})).status, 200);
    assert.equal((await send("access")).status, 401);
    const now = Date.now();
    for (const [expired, idle] of [
      [true, false],
      [false, true],
      [false, false],
    ]) {
      session = randomBytes(32).toString("base64url");
      await db.adminSession.create({
        data: {
          digest: hash(session),
          operatorId,
          verified: true,
          expiresAt: new Date(now + (expired ? -1 : 60000)),
          touchedAt: new Date(now - (idle ? 31 * 60000 : 0)),
        },
      });
      if (!expired && !idle) await db.adminOperator.update({ where: createBody, data: { active: false } });
      assert.equal((await send("access")).status, 401);
      assert.equal(await db.adminSession.count({ where: { digest: hash(session) } }), 0);
    }
    assert.equal(await db.user.count({ where: createBody }), 0);
  } finally {
    process.env = saved;
    await db.user.deleteMany({ where: { id: { in: inserted } } });
    await db.adminAccessLog.deleteMany({ where: { requestId: { in: requests } } });
    await db.adminNonce.deleteMany({ where: { id: { in: requests } } });
    await db.adminOperator.deleteMany({ where: { githubId: operatorId } });
    await pool.disconnect();
  }
});
