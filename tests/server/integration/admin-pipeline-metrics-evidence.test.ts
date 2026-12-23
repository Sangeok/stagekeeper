import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { Prisma, PrismaClient } from "../../../src/generated/prisma/client";
import { serveAdmin } from "../../../src/server/admin/handler";
import { connections, fixture, seedPipelineVersion, testDatabaseUrl } from "./support";

const from = Date.parse("2024-02-27T15:00:00.000Z");
const at = (minutes: number) => new Date(from + minutes * 60000);
const asOf = at(3600);
const period = { from: "2024-02-28", until: "2024-03-02" };
const extension = { ...period, withDiagnostics: true, withEvidence: true };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const origin = "http://127.0.0.1:54738";

async function analytics(t: TestContext) {
  const pool = connections(1);
  const [db] = pool.all;
  const scoped = db.$extends({ query: { async $queryRaw({ args, query }) {
    if (JSON.stringify(args).includes("clock_timestamp")) return [{ now: asOf }];
    return query(args);
  } } }) as unknown as PrismaClient;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = randomInt(1_620_000_000, 1_679_999_000);
  const session = randomBytes(32).toString("base64url");
  const requests: string[] = [];
  const users: string[] = [];
  const saved = process.env;
  process.env = {
    ...saved, DATABASE_URL: testDatabaseUrl(), ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin,
    ADMIN_VERIFY_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64"), ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
  };
  delete process.env.VERCEL_ENV;
  t.after(async () => {
    process.env = saved;
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: requests } } });
      await db.adminNonce.deleteMany({ where: { id: { in: requests } } });
      await db.adminOperator.deleteMany({ where: { githubId: id } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await pool.disconnect();
    }
  });
  await db.adminOperator.create({ data: { githubId: id, active: true, permissions: ["pipelines.metrics"] } });
  await db.adminSession.create({ data: { digest: hash(session), operatorId: id, verified: true, expiresAt: at(3630), touchedAt: asOf } });

  function request(body: unknown) {
    const host = process.env.ADMIN_SERVICE_ORIGIN!;
    const path = "/api/admin/v1/metrics/pipelines";
    const time = String(Date.now());
    const nonce = randomUUID();
    const raw = JSON.stringify(body);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", process.env.ADMIN_REALM, host, "POST", path, time, nonce, hash(session), hash(raw),
    ].join("\n")), privateKey).toString("base64url");
    requests.push(nonce);
    return { nonce, request: new Request(host + path, { method: "POST", body: raw, headers: {
      host: new URL(host).host, "x-admin-time": time, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": session,
    } }) };
  }
  const send = (body: unknown = extension) => serveAdmin(request(body).request, scoped);

  async function board(status = "done") {
    const f = await fixture(db, { status });
    users.push(f.userId);
    await db.user.update({ where: { id: f.userId }, data: { createdAt: at(-240) } });
    await db.project.update({ where: { id: f.projectId }, data: { createdAt: at(-120) } });
    await db.boardItem.update({ where: { id: f.boardItemId }, data: { proposedOn: at(-90) } });
    const version = await seedPipelineVersion(db, {
      projectId: f.projectId, version: 1, nodes: ["implement", "accept"], gates: ["before-accept", "before-assign-work"],
      format: "slots-v1", createdBy: "synthetic",
    });
    return { ...f, versionId: version.id };
  }

  const permit = (permissions: string[]) => db.adminOperator.update({ where: { githubId: id }, data: { permissions } });
  return { db, scoped, id, request, send, board, permit };
}

async function success(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return response.json();
}

async function closed(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal((await response.text()).length, 0);
}

it("returns board evidence only in the explicit v1 extension and counts period-only transitions or acceptance failures as activity", async t => {
  const f = await analytics(t);
  const board = await f.board();
  const failure = await f.board();
  await f.db.transitionEvent.create({ data: { boardItemId: board.boardItemId, from: "implementing", to: "done", actor: "pipeline", at: at(0) } });
  await f.db.acceptanceFailure.create({ data: {
    boardItemId: failure.boardItemId, checks: [1], note: "synthetic acceptance failure", path: "fixture",
    commit: "fixture", at: at(1440), clearedAt: at(1441),
  } });
  const previous = await success(await f.send(period));
  assert.equal(previous.state, "empty");
  assert.equal(Object.hasOwn(previous.data, "issues"), false);
  assert.equal(Object.hasOwn(previous.data, "evidence"), false);
  const diagnostics = await success(await f.send({ ...period, withDiagnostics: true }));
  assert.deepEqual(diagnostics.data.issues, []);
  assert.equal(Object.hasOwn(diagnostics.data, "evidence"), false);

  const result = await success(await f.send());
  assert.deepEqual([result.version, result.timezone, result.asOf, result.state], [1, "Asia/Seoul", asOf.toISOString(), "ready"]);
  assert.deepEqual(result.data.evidence, {
    activeBoards: 1, doneBoards: 1, failedAcceptanceBoards: 1, unresolvedAcceptanceBoards: 0,
    discarded: 0, itemGate: 0, itemProgress: 0, itemUnknown: 0, models: [],
  });
  assert.deepEqual(result.data.daily.map((row: { day: string }) => row.day), ["2024-02-28", "2024-02-29", "2024-03-01"]);
  const { evidence, ...compatible } = result.data;
  assert.equal(evidence.activeBoards, 1);
  assert.deepEqual(compatible, diagnostics.data);
  const leap = await success(await f.send({ ...extension, from: "2024-02-29", until: "2024-03-01" }));
  assert.deepEqual([leap.state, leap.data.evidence.activeBoards, leap.data.evidence.failedAcceptanceBoards], ["ready", 0, 1]);
  assert.deepEqual(leap.data.interventions, { web: 0, session: 0, planRevisions: 0 });

  for (const invalid of [
    { ...period, withEvidence: true }, { ...extension, withDiagnostics: false },
    { ...extension, withEvidence: false }, { ...extension, withEvidence: "true" },
    { ...extension, model: "gpt-4o" }, { ...extension, from: "2023-02-29" },
  ]) await closed(await f.send(invalid), 400);
  await f.permit(["analytics.read", "members.list", "members.read"]);
  await closed(await f.send(), 403);
  await f.permit(["pipelines.metrics"]);
  process.env.ADMIN_REALM = "preview";
  process.env.ADMIN_SERVICE_ORIGIN = "https://fixture.invalid";
  const withheld = await success(await f.send());
  assert.deepEqual(withheld, { ...period, version: 1, asOf: asOf.toISOString(), timezone: "Asia/Seoul", state: "withheld", data: null });
  process.env.ADMIN_REALM = "local";
  process.env.ADMIN_SERVICE_ORIGIN = origin;
  const { nonce, request } = f.request(extension);
  await f.db.adminAccessLog.create({ data: { requestId: nonce, action: "fixture", status: 200 } });
  await closed(await serveAdmin(request, f.scoped), 503);
  assert.equal(await f.db.adminNonce.count({ where: { id: nonce } }), 0);
  assert.equal(await f.db.acceptanceFailure.count({ where: { boardItemId: failure.boardItemId } }), 1);
  assert.equal(await f.db.transitionEvent.count({ where: { boardItemId: board.boardItemId } }), 1);
});

type Analytics = Awaited<ReturnType<typeof analytics>>;
type Board = Awaited<ReturnType<Analytics["board"]>>;

function addRun(f: Analytics, board: Board, createdAt: Date, enteredAt: Date, closedAt: Date | null, node = "implement") {
  return f.db.pipelineRun.create({ data: {
    boardItemId: board.boardItemId, versionId: board.versionId, entryId: randomUUID(),
    node, createdAt, enteredAt, closedAt,
  } });
}

function addEvent(f: Analytics, board: Board, data: Omit<Prisma.TransitionEventUncheckedCreateInput, "boardItemId">) {
  return f.db.transitionEvent.create({ data: { boardItemId: board.boardItemId, ...data } });
}

function acceptanceFailure(f: Analytics, board: Board, mark: number, cleared: number | null) {
  return f.db.acceptanceFailure.create({ data: {
    boardItemId: board.boardItemId, checks: [1], note: "synthetic failed check", path: "fixture", commit: "fixture",
    at: at(mark), clearedAt: cleared === null ? null : at(cleared),
  } });
}

it("attributes owner discards only to a provable last run and disambiguates reopened boards, current steps and acceptance", async t => {
  const f = await analytics(t);
  const marker = "synthetic-private-evidence";
  const [valid, otherOwner, late, latest, reopened, tied, staleEntry, completion, unchanged, plans, historicalFailure, futureDiscard, futureFailure] =
    await Promise.all(Array.from({ length: 13 }, () => f.board("implementing")));

  async function discard(board: Board, runId: string, discardedAt: number, eventAt: number, actorId = board.userId) {
    await f.db.boardItem.update({ where: { id: board.boardItemId }, data: { currentRunId: runId, discardedAt: at(discardedAt) } });
    await addEvent(f, board, { from: "implementing", to: null, note: "discard", actor: "human", actorId, channel: "web", at: at(eventAt) });
  }

  const validRun = await addRun(f, valid, at(10), at(12), at(31));
  await discard(valid, validRun.id, 30, 29.999);
  const otherRun = await addRun(f, otherOwner, at(40), at(41), at(50));
  await discard(otherOwner, otherRun.id, 45, 44, valid.userId);
  const lateRun = await addRun(f, late, at(60), at(61), at(70));
  await discard(late, lateRun.id, 80, 79);

  await addRun(f, latest, at(90), at(91), at(100));
  const lastRun = await addRun(f, latest, at(110), at(111), at(121));
  await addEvent(f, latest, {
    from: "implementing", to: null, note: "discard", actor: "human", actorId: latest.userId, channel: "web", at: at(95),
  });
  await discard(latest, lastRun.id, 120, 119.999);

  const previouslyClosed = await addRun(f, reopened, at(130), at(131), at(140));
  await discard(reopened, previouslyClosed.id, 135, 134);
  const reopenedRun = await addRun(f, reopened, at(150), at(151), null);
  await f.db.boardItem.update({ where: { id: reopened.boardItemId }, data: { currentRunId: reopenedRun.id, discardedAt: null } });

  const firstTied = await addRun(f, tied, at(160), at(161), at(170));
  await addRun(f, tied, at(160), at(161), at(170));
  await discard(tied, firstTied.id, 169, 168);
  const staleRun = await addRun(f, staleEntry, at(180), at(185), at(190));
  await discard(staleEntry, staleRun.id, 189, 184);

  for (const [started, closedAt] of [[330, 340], [350, 360]]) {
    const completed = await addRun(f, completion, at(started), at(started + 1), at(closedAt));
    await addEvent(f, completion, {
      actor: "pipeline", actorId: completed.id, note: "pipeline-completed:" + completed.id,
      from: "implementing", to: "done", at: at(closedAt),
    });
    if (started === 330) {
      const agent = await f.db.agentRun.create({ data: {
        projectId: completion.projectId, pipelineRunId: completed.id, pipelineEntryId: completed.entryId,
        agent: "main-loop", key: completion.key,
        stepId: "report", tokenId: marker, openedAt: at(started + 2), closedAt: at(started + 8),
      } });
      await f.db.report.create({ data: {
        boardItemId: completion.boardItemId, agentRunId: agent.id, actor: "main-loop", isAcceptance: true,
        path: marker, commit: marker, at: at(started + 5),
      } });
      await addEvent(f, completion, {
        actor: "human", actorId: completion.userId, channel: "web", from: "done", to: "implementing", at: at(345),
      });
    } else {
      await discard(completion, completed.id, 359.999, 359.998);
    }
  }
  await addEvent(f, unchanged, { actor: "pipeline", from: "done", to: "done", at: at(370), note: marker });
  await addEvent(f, unchanged, { actor: "pipeline", from: null, to: "done", at: at(371) });
  await f.db.transitionEvent.createMany({ data: [-2, 0, 3599, 3601, 4320].map(mark => ({
    boardItemId: plans.boardItemId, actor: "agent", note: "plan", from: "planning", to: "planning", at: at(mark),
  })) });
  await addEvent(f, plans, {
    actor: "human", actorId: plans.userId, channel: "session", from: "planning", to: "in_review", at: at(30),
  });

  await acceptanceFailure(f, completion, 355, 356);
  await acceptanceFailure(f, completion, 358, 359);
  await acceptanceFailure(f, valid, 20, null);
  await acceptanceFailure(f, historicalFailure, -10, 3601);
  await f.db.boardItem.update({ where: { id: futureDiscard.boardItemId }, data: { discardedAt: at(3602) } });
  await acceptanceFailure(f, futureDiscard, 3599, 3600);
  await acceptanceFailure(f, futureDiscard, 3600, null);
  await acceptanceFailure(f, futureFailure, 3601, null);

  for (const [status, node] of [
    ["in_review", "before-accept"], ["on_hold", "before-accept"], ["implementing", "implement"], ["planning", "unknown-phase"],
  ]) {
    const board = await f.board(status);
    const run = await addRun(f, board, at(-15), at(-12), null, node);
    await f.db.boardItem.update({ where: { id: board.boardItemId }, data: { currentRunId: run.id } });
  }
  await f.db.pipelineWorkRun.create({ data: {
    projectId: plans.projectId, versionId: plans.versionId, node: "before-assign-work", entryId: randomUUID(),
    inputKey: marker, createdAt: at(-1),
  } });

  const response = await f.send();
  assert.equal(response.status, 200);
  const serial = await response.text();
  assert.equal([marker, completion.boardItemId, validRun.id, reopenedRun.id, valid.userId, tied.projectId].some(value => serial.includes(value)), false);
  const { data } = JSON.parse(serial);
  assert.deepEqual(data.ended, { total: 11, completed: 2, eligible: 2, confirmed: 1 });
  assert.deepEqual(data.current, { work: 1, item: 5, gate: 2, held: 1 });
  assert.deepEqual(data.interventions, { web: 9, session: 1, planRevisions: 2 });
  assert.deepEqual(data.evidence, {
    activeBoards: 10, doneBoards: 1, failedAcceptanceBoards: 3, unresolvedAcceptanceBoards: 2,
    discarded: 2, itemGate: 1, itemProgress: 2, itemUnknown: 1, models: [],
  });
  assert.equal(data.ended.total - data.ended.completed - data.evidence.discarded, 7);
});

it("keeps current-only evidence in an empty period without inventing activity or model counts", async t => {
  const f = await analytics(t);
  const board = await f.board("implementing");
  const opened = await addRun(f, board, at(-8), at(-7), null);
  await f.db.boardItem.update({ where: { id: board.boardItemId }, data: { currentRunId: opened.id } });
  await acceptanceFailure(f, board, -6, null);
  const response = await success(await f.send());
  assert.equal(response.state, "empty");
  assert.deepEqual(response.data.current, { work: 0, item: 1, held: 0, gate: 0 });
  assert.deepEqual(response.data.evidence, {
    activeBoards: 0, doneBoards: 0, failedAcceptanceBoards: 0, unresolvedAcceptanceBoards: 1,
    discarded: 0, itemGate: 0, itemProgress: 1, itemUnknown: 0, models: [],
  });
  assert.deepEqual(response.data.interventions, { web: 0, session: 0, planRevisions: 0 });
  assert.deepEqual(response.data.attempts, { groups: 0, firstSuccess: 0, retried: 0, retries: 0, unresolved: 0 });
});

it("uses exact model codes independently for requests and observations, preserving the old totals and durations", async t => {
  const f = await analytics(t);
  const board = await f.board();
  const run = await addRun(f, board, at(-20), at(-19), at(-18));
  const marker = "synthetic-model-redaction";
  const models = [
    "gpt-4o", "gpt-6.2-sol", "gpt-6.3-astra", "gpt-6.4-terra", "gpt-6.4-luna",
    "claude-opus-4-6", "claude-sonnet-4-5", "claude-3-7-sonnet-20250219",
  ];
  function attempt(
    owner: Board, runId: string, minute: number, requestedModel: string | null, observedModel: string | null,
    state: string, endedAt: Date | null,
  ) {
    return {
      id: randomUUID(), projectId: owner.projectId, requestId: randomUUID(), tokenId: marker, proofHash: marker,
      session: marker, host: marker, ownerClient: "codex", ownerMode: "foreground", runKind: "item", runId,
      entryId: randomUUID(), itemKey: owner.key, slot: "implement", actor: "main-loop", client: "codex", round: "1",
      state, requestedModel, observedModel, createdAt: at(minute), endedAt, expiresAt: at(minute + 60),
    } satisfies Prisma.ModelAttemptUncheckedCreateInput;
  }
  const rows = models.map((model, index) => attempt(
    board, run.id, index, model, models[models.length - 1 - index], ["done", "failed", "uncertain"][index % 3],
    index === 2 ? null : index === 6 ? at(index - 1) : index === 7 ? at(3601) : at(index + (index + 1) / 60),
  ));
  const exactBoundary = rows[0];
  rows.push(
    attempt(board, run.id, 10, "gpt-6.2-sol-preview", marker, "done", at(10.1)),
    attempt(board, run.id, 11, "opus", "GPT-4O", "failed", at(11 + 2 / 60)),
    attempt(board, run.id, 12, "g62s", null, "retry", at(12 + 4 / 60)),
    attempt(board, run.id, 13, null, "claude-sonnet-4-5-unsupported", "done", at(13 + 8 / 60)),
    attempt(board, run.id, 14, null, null, "running", null),
  );
  const offPeriod = [
    attempt(board, run.id, -1, "gpt-4o", "gpt-4o", "done", at(0)),
    attempt(board, run.id, 3601, "gpt-4o", "gpt-4o", "done", at(3602)),
    attempt(board, run.id, 4320, "gpt-4o", "gpt-4o", "done", at(4321)),
  ];
  assert.equal((await f.db.modelAttempt.createMany({
    data: [...rows, { ...exactBoundary, id: randomUUID() }, ...offPeriod], skipDuplicates: true,
  })).count, 16);

  const omitted = await f.board();
  const adminOwned = await f.board();
  const erased = await f.board();
  const excludedId = f.id + 1;
  await f.db.user.update({ where: { id: omitted.userId }, data: { githubId: excludedId } });
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = String(excludedId);
  await f.db.user.update({ where: { id: adminOwned.userId }, data: { githubId: f.id } });
  for (const other of [omitted, adminOwned, erased]) {
    const run = await addRun(f, other, at(0), at(1), at(2));
    await f.db.modelAttempt.create({ data: attempt(other, run.id, 0, "gpt-4o", "gpt-4o", "done", at(1)) });
    await addEvent(f, other, { actor: "pipeline", from: "implementing", to: "done", at: at(2) });
    await acceptanceFailure(f, other, 2, null);
  }
  await f.db.user.delete({ where: { id: erased.userId } });

  const diagnostic = await success(await f.send({ ...period, withDiagnostics: true }));
  const response = await f.send();
  assert.equal(response.status, 200);
  const serial = await response.text();
  assert.equal([marker, run.id, exactBoundary.id, adminOwned.userId, omitted.projectId, ...models, "GPT-4O", "opus"].some(value => serial.includes(value)), false);
  const { data } = JSON.parse(serial);
  const { evidence, ...previous } = data;
  assert.deepEqual(previous, diagnostic.data);
  assert.deepEqual(data.attempts, { groups: 7, firstSuccess: 4, retried: 0, retries: 0, unresolved: 6 });
  assert.deepEqual([evidence.activeBoards, evidence.failedAcceptanceBoards, evidence.unresolvedAcceptanceBoards], [0, 0, 0]);
  assert.equal(data.ended.total, 0);
  assert.equal(evidence.models.length, 20);
  const safe = ["g4o", "g62s", "g63a", "g64l", "g64t", "o46", "other", "s37", "s45", "unknown"];
  type Row = { dimension: string; label: string; total: number; success: number; failed: number; unknown: number; duration: {
    count: number; meanMs: number | null; medianMs: number | null; p95Ms: number | null;
  } };
  const modelRows = evidence.models as Row[];
  for (const direction of ["requested", "observed"]) {
    const rows = modelRows.filter(row => row.dimension === direction);
    const sum = (rows: Row[]) => rows.reduce((acc, row) => [
      acc[0] + row.total, acc[1] + row.success, acc[2] + row.failed, acc[3] + row.unknown, acc[4] + row.duration.count,
    ], [0, 0, 0, 0, 0]);
    assert.deepEqual(rows.map(row => row.label), safe);
    assert.deepEqual(sum(rows), [13, 4, 3, 6, 9]);
    assert.deepEqual(sum(rows), sum((previous.breakdown as Row[]).filter(row => row.dimension === direction)));
    assert(rows.every(row => row.total === row.success + row.failed + row.unknown));
  }
  const find = (dimension: string, label: string) => {
    const row = modelRows.find(value => value.dimension === dimension && value.label === label);
    assert.ok(row);
    return row;
  };
  assert.deepEqual(find("requested", "g4o").duration, { count: 1, meanMs: 1000, medianMs: 1000, p95Ms: 1000 });
  assert.deepEqual(find("observed", "g4o").duration, { count: 0, meanMs: null, medianMs: null, p95Ms: null });
  assert.deepEqual(find("requested", "other").duration, { count: 3, meanMs: 4000, medianMs: 4000, p95Ms: 5800 });
  const absent = find("observed", "unknown");
  assert.deepEqual([absent.total, absent.success, absent.unknown, absent.duration.count], [2, 0, 2, 1]);
});
