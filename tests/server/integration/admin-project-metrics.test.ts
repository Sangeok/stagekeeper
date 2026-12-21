import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { serveAdmin } from "../../../src/server/admin/handler";
import { pipelineMetricsIn } from "../../../src/server/admin/pipeline-metrics";
import { projectMetricsIn } from "../../../src/server/admin/project-metrics";
import { usageAnalyticsIn } from "../../../src/server/admin/usage-analytics";
import { connections, seedPipelineVersion } from "./support";

const analysis = ["analytics.read"];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const date = (value: string) => new Date(value);
const period = { from: "2004-05-05", until: "2004-05-08" };
const asOf = date("2004-05-07T15:01:00Z");
const emptyDistribution = { zero: 0, one: 0, twoToFive: 0, sixPlus: 0 };

async function projectAnalytics(t: TestContext) {
  const pool = connections(1);
  const [db] = pool.all;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const operatorId = randomInt(700_000_000, 800_000_000);
  const session = randomBytes(32).toString("base64url");
  const requests: string[] = [];
  const users: string[] = [];
  const saved = process.env;
  process.env = {
    ...saved, VERCEL_ENV: undefined, ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: "http://127.0.0.1:54738",
    ADMIN_VERIFY_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
  };
  t.after(async () => {
    process.env = saved;
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: requests } } });
      await db.adminNonce.deleteMany({ where: { id: { in: requests } } });
      await db.adminOperator.deleteMany({ where: { githubId: operatorId } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await pool.disconnect();
    }
  });
  const now = new Date();
  await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions: analysis } });
  await db.adminSession.create({ data: {
    digest: hash(session), operatorId, verified: true, touchedAt: now, expiresAt: new Date(now.getTime() + 300000),
  } });

  function request(input: unknown = period, operation = "metrics/projects", token = session) {
    const path = "/api/admin/v1/" + operation;
    const origin = process.env.ADMIN_SERVICE_ORIGIN!;
    const time = String(Date.now());
    const nonce = randomUUID();
    const body = JSON.stringify(input);
    requests.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", process.env.ADMIN_REALM, origin, "POST", path, time, nonce, hash(token), hash(body),
    ].join("\n")), privateKey).toString("base64url");
    return new Request(origin + path, { method: "POST", body, headers: {
      host: new URL(origin).host, "x-admin-time": time, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": token,
    } });
  }

  async function account(createdAt: Date, githubId = -randomInt(1, 2_000_000_000)) {
    const row = await db.user.create({ data: { login: randomUUID(), githubId, createdAt } });
    users.push(row.id);
    return row;
  }

  async function project(ownerUserId: string, createdAt: Date, workspaces: number, status: "selected" | "unselected" | "disconnected") {
    const privateText = randomUUID();
    const project = await db.project.create({ data: {
      ownerUserId, createdAt, slug: privateText, name: privateText, repo: privateText, repoOwner: privateText, branch: privateText,
      available: status === "selected",
      disconnectedAt: status === "disconnected" ? createdAt : null,
    } });
    await db.workspace.createMany({ data: Array.from({ length: workspaces }, (_, index) => ({
      projectId: project.id, wsId: `fixture-${index}`, path: privateText, agent: `fixture-${index}`, verify: [], readOnly: [],
    })) });
    return project;
  }

  async function board(target: Awaited<ReturnType<typeof project>>) {
    const backlog = await db.backlogItem.create({ data: {
      projectId: target.id, key: "FIXTURE", title: target.name, source: target.name, area: target.name,
      addedBy: "work-discoverer", createdAt: target.createdAt,
    } });
    const board = await db.boardItem.create({ data: {
      projectId: target.id, backlogItemId: backlog.id, agent: "dev", status: "proposed", reason: target.name, results: [],
      proposedOn: target.createdAt,
    } });
    const version = await seedPipelineVersion(db, {
      projectId: target.id, version: 1, nodes: ["implement"], gates: [], format: "slots-v1", createdBy: target.ownerUserId,
    });
    return { key: backlog.key, boardId: board.id, versionId: version.id };
  }

  async function read(range = period, clock = asOf) {
    const result = await db.$transaction(tx => projectMetricsIn(tx, range, analysis, clock), { isolationLevel: "RepeatableRead" });
    assert.equal(result.status, 200);
    assert(result.data?.data);
    return { ...result.data, data: result.data.data };
  }

  return { db, operatorId, request, account, project, board, read, send: (request: Request) => serveAdmin(request, db) };
}

async function expectDenied(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
}

it("checks the current analysis permission, proof, date range, database and aggregate-only audit", async t => {
  const { db, operatorId, request, send } = await projectAnalytics(t);
  const absent = request();
  absent.headers.delete("x-admin-proof");
  await expectDenied(await send(absent), 403);
  const invalidProof = request();
  invalidProof.headers.set("x-admin-proof", randomUUID());
  await expectDenied(await send(invalidProof), 403);
  await expectDenied(await send(request(period, "metrics/projects", "")), 401);
  await expectDenied(await send(request({}, "members/projects")), 403);
  await expectDenied(await send(request({}, "members/search")), 403);
  await expectDenied(await send(request(period, "metrics/pipelines")), 403);

  for (const input of [
    { ...period, memberRef: "fixture" }, { ...period, supportId: "fixture" }, { ...period, role: "analytics.read" },
    { from: "2004-05-05", until: "2004-05-05" }, { from: "2004-04-31", until: "2004-05-08" },
    { from: "2004-05-05", until: "2004-08-04" }, { from: "2099-01-01", until: "2099-01-02" },
  ]) await expectDenied(await send(request(input)), 400);
  await expectDenied(await send(new Request(process.env.ADMIN_SERVICE_ORIGIN + "/api/admin/v1/metrics/projects")), 404);

  const signed = request();
  const reused = signed.clone();
  const response = await send(signed);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const payload = await response.json();
  assert.equal(payload.state, "empty");
  assert.deepEqual({ version: payload.version, timezone: payload.timezone, from: payload.from, until: payload.until },
    { ...period, version: 1, timezone: "Asia/Seoul" });
  assert.equal(new Date(payload.asOf).toISOString(), payload.asOf);
  assert.equal(payload.data.daily.length, 3);
  await expectDenied(await send(reused), 403);
  assert.deepEqual(await db.adminAccessLog.findUniqueOrThrow({
    where: { requestId: signed.headers.get("x-admin-nonce")! },
    select: { action: true, operatorId: true, status: true, subject: true, reason: true },
  }), { action: "metrics/projects", operatorId, status: 200, subject: null, reason: null });

  const database = process.env.DATABASE_URL!;
  process.env.DATABASE_URL = database.replace(/stagekeeper_test_[^/?]+/, "stagekeeper_test_wrong_projects");
  const isolated = await send(request());
  const withheld = await isolated.json();
  assert.equal(isolated.status, 200);
  assert.deepEqual(withheld, { ...period, version: 1, timezone: "Asia/Seoul", asOf: withheld.asOf, state: "withheld", data: null });
  process.env.DATABASE_URL = database;
  process.env.ADMIN_REALM = "preview";
  process.env.ADMIN_SERVICE_ORIGIN = "https://fixture.example";
  assert.equal((await (await send(request())).json()).state, "withheld");
  process.env.ADMIN_REALM = "local";
  process.env.ADMIN_SERVICE_ORIGIN = "http://127.0.0.1:54738";
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = "invalid";
  await expectDenied(await send(request()), 503);
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = "";

  await db.adminOperator.update({ where: { githubId: operatorId }, data: {
    permissions: ["members.list", "members.read", "projects.read", "pipelines.metrics"],
  } });
  await expectDenied(await send(request()), 403);
  await db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions: analysis, active: false } });
  await expectDenied(await send(request()), 401);
});

it("counts retained owners by holdings and deduplicates each period's projects before counting runs", async t => {
  const { db, operatorId, request, send, account, project, board, read } = await projectAnalytics(t);
  const joined = date("2004-05-01T00:00:00Z");
  const justBefore = date("2004-05-04T14:59:59.999Z");
  const firstDay = date("2004-05-04T15:00:00Z");
  const secondDay = date("2004-05-05T15:00:00Z");
  const until = date("2004-05-07T15:00:00Z");
  const afterClock = new Date(asOf.getTime() + 1);
  await account(joined);
  const one = await account(joined);
  const several = await account(joined);
  const many = await account(joined);
  const future = await account(afterClock);
  const operator = await account(joined, operatorId);
  const excludedId = randomInt(600_000_000, 700_000_000);
  const excluded = await account(joined, excludedId);
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = String(excludedId);

  const first = await project(one.id, firstDay, 1, "selected");
  const old = await project(several.id, justBefore, 3, "disconnected");
  await db.project.update({ where: { id: old.id }, data: { disconnectedAt: null, available: true } });
  const today = await project(several.id, until, 1, "unselected");
  const otherProjects = [];
  for (const [workspaces, status] of [
    [3, "disconnected"], [2, "selected"], [1, "selected"], [1, "unselected"], [1, "unselected"], [0, "disconnected"],
  ] as const) otherProjects.push(await project(many.id, justBefore, workspaces, status));
  const [disconnected] = otherProjects;
  await project(one.id, afterClock, 2, "selected");
  await project(future.id, afterClock, 2, "selected");

  const firstRun = await board(first);
  const oldRun = await board(old);
  const disconnectedRun = await board(disconnected);
  const todayRun = await board(today);
  const source = await db.pipelineWorkRun.create({ data: {
    projectId: first.id, versionId: firstRun.versionId, node: "assign-work", entryId: randomUUID(),
    inputKey: first.name, assignedBoardItemId: firstRun.boardId, createdAt: firstDay, closedAt: secondDay,
  } });
  const run = async (
    item: Awaited<ReturnType<typeof board>>, createdAt: Date, startedBy?: string, sourceWorkRunId?: string,
  ) => db.pipelineRun.create({ data: {
    boardItemId: item.boardId, versionId: item.versionId, node: "implement", entryId: randomUUID(),
    createdAt, enteredAt: createdAt, startedBy, sourceWorkRunId,
  } });
  const direct = await run(firstRun, firstDay, one.id);
  await run(firstRun, date("2004-05-04T16:00:00Z"), undefined, source.id);
  await run(firstRun, secondDay, one.id);
  await run(disconnectedRun, date("2004-05-05T15:01:00Z"));
  await run(oldRun, justBefore, several.id);
  await run(firstRun, until, one.id);
  await run(todayRun, asOf, several.id);
  await run(firstRun, afterClock, one.id);
  await run({ ...firstRun, versionId: todayRun.versionId }, firstDay);
  const foreignBacklog = await db.backlogItem.findUniqueOrThrow({ where: { projectId_key: { projectId: old.id, key: oldRun.key } } });
  const invalidBoard = await db.boardItem.create({ data: {
    projectId: first.id, backlogItemId: foreignBacklog.id, agent: "dev", status: "proposed", reason: first.name, results: [],
  } });
  await run({ ...firstRun, boardId: invalidBoard.id }, firstDay);
  await db.agentRun.create({ data: {
    projectId: first.id, agent: "dev", tokenId: first.name, key: firstRun.key, stepId: "implement", openedAt: firstDay,
  } });
  for (const user of [operator, excluded]) {
    const internal = await project(user.id, firstDay, 1, "selected");
    await run(await board(internal), firstDay, user.id);
  }

  const result = await read();
  assert.equal(result.state, "ready");
  assert.deepEqual(result.data, {
    current: { accounts: 4, projects: 9, connected: 7, selected: 4, workspaces: 13 },
    distribution: {
      projects: { zero: 1, one: 1, twoToFive: 1, sixPlus: 1 },
      workspaces: { zero: 1, one: 1, twoToFive: 1, sixPlus: 1 },
    },
    period: { registered: 1, runningProjects: 2, runs: 4 },
    daily: [
      { day: "2004-05-05", registered: 1, runningProjects: 1, runs: 2 },
      { day: "2004-05-06", registered: 0, runningProjects: 2, runs: 2 },
      { day: "2004-05-07", registered: 0, runningProjects: 0, runs: 0 },
    ],
  });
  const older = await read({ from: "2004-05-04", until: "2004-05-05" });
  assert.deepEqual(older.data.period, { registered: 7, runningProjects: 1, runs: 1 });
  assert.deepEqual(older.data.current, result.data.current);
  assert.deepEqual(older.data.distribution, result.data.distribution);
  const todayOnly = await read({ from: "2004-05-08", until: "2004-05-09" });
  assert.deepEqual(todayOnly.data.period, { registered: 1, runningProjects: 2, runs: 2 });
  assert.deepEqual(todayOnly.data.daily, [{ day: "2004-05-08", registered: 1, runningProjects: 2, runs: 2 }]);

  const quality = await db.$transaction(tx => pipelineMetricsIn(tx, period, ["pipelines.metrics"], asOf));
  assert.equal(quality.data?.data?.started.item, result.data.period.runs);
  assert.deepEqual(quality.data?.data?.daily.map(day => day.started), [2, 2, 0]);
  const usage = await db.$transaction(tx => usageAnalyticsIn(tx, period, analysis, asOf));
  assert.deepEqual(usage.data?.data?.daily.map(day => [day.starts, day.automatic, day.agentRuns]), [[1, 1, 1], [1, 0, 0], [0, 0, 0]]);

  const response = await send(request());
  assert.equal(response.status, 200);
  const raw = await response.text();
  for (const value of [first.name, first.id, firstRun.boardId, firstRun.versionId, one.id, one.login, direct.id, "FIXTURE", String(excludedId)])
    assert(!raw.includes(value));

  await db.project.delete({ where: { id: disconnected.id } });
  const withoutProject = await read();
  assert.deepEqual(withoutProject.data.period, { registered: 1, runningProjects: 1, runs: 3 });
  assert.deepEqual(withoutProject.data.current, { accounts: 4, projects: 8, connected: 7, selected: 4, workspaces: 10 });
  assert.deepEqual(withoutProject.data.distribution, {
    projects: { zero: 1, one: 1, twoToFive: 2, sixPlus: 0 },
    workspaces: { zero: 1, one: 1, twoToFive: 2, sixPlus: 0 },
  });

  await db.user.delete({ where: { id: several.id } });
  const withoutOwner = await read({ from: "2004-05-08", until: "2004-05-09" });
  assert.deepEqual(withoutOwner.data.period, { registered: 0, runningProjects: 1, runs: 1 });
  assert.deepEqual(withoutOwner.data.current, { accounts: 3, projects: 6, connected: 5, selected: 3, workspaces: 6 });

  const empty = await read({ from: "2004-04-05", until: "2004-04-06" });
  assert.equal(empty.state, "empty");
  assert.deepEqual(empty.data.current, withoutOwner.data.current);
  assert.deepEqual(empty.data.daily, [{ day: "2004-04-05", registered: 0, runningProjects: 0, runs: 0 }]);
  const noAccounts = await read({ from: "2004-04-05", until: "2004-04-06" }, date("2004-04-06T00:00:00Z"));
  assert.equal(noAccounts.state, "empty");
  assert.deepEqual(noAccounts.data.current, { accounts: 0, projects: 0, connected: 0, selected: 0, workspaces: 0 });
  assert.deepEqual(noAccounts.data.distribution, { projects: emptyDistribution, workspaces: emptyDistribution });
});
