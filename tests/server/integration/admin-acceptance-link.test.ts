import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { readDashboardPipelinesIn } from "@/server/admin/dashboard-pipelines";
import { readItemRunsIn } from "@/server/admin/item-run";
import { metricsLocalDay } from "@/server/admin/metrics-access";
import { readPipelineRunMetricsIn } from "@/server/admin/pipeline-metrics-runs";
import { readUsageActivationIn } from "@/server/admin/usage-analytics-activation";
import { registerTools } from "@/server/mcp/api";
import { createToolDeps } from "@/server/mcp/deps";
import { createBoardService } from "@/server/pipeline/api";
import { cleanup, connections, fixture, pipelineState, seedPipelineVersion, type Fixture } from "./support";

type ReportInput = { key: string; actor: string; path: string; commit: string; runId?: string };
type ReportResponse = { isError?: boolean; content: { type: string; text: string }[] };
const day = 24 * 60 * 60 * 1000;

function reportInput(f: Fixture): ReportInput {
  return { key: f.key, actor: "main-loop", path: "docs/agents/main-loop/K-1.md", commit: "abc1234" };
}

async function submitMcpReport(db: PrismaClient, f: Fixture, input = reportInput(f), userId = f.userId) {
  type Handler = (args: object, context: object) => Promise<ReportResponse>;
  let reportTool: { parse: (input: object) => object; submit: Handler } | undefined;
  const server = {
    registerTool(name: string, config: { inputSchema: { parse: (input: object) => object } }, handler: Handler) {
      if (name === "report_submit") reportTool = { parse: args => config.inputSchema.parse(args), submit: handler };
    },
  };
  registerTools(server as unknown as Parameters<typeof registerTools>[0], createToolDeps(db));
  assert.ok(reportTool);
  return reportTool.submit(reportTool.parse({ project: f.id, ...input }), {
    http: { authInfo: { extra: { userId, tokenId: "acceptance-fixture" } } },
  });
}

function scenarios(t: TestContext) {
  const pool = connections(2);
  const [db, second] = pool.all;
  const owners: string[] = [];
  t.after(async () => {
    try {
      for (const id of owners) await cleanup(db, id);
    } finally { await pool.disconnect(); }
  });
  async function item(options: { format?: "slots-v1" | null; nodes?: string[]; gates?: string[]; node?: string; status?: string } = {}) {
    const f = await fixture(db, { status: options.status ?? "done", plan: "pro", validation: "pass", planPath: "plan.md" });
    owners.push(f.userId);
    const format = options.format === undefined ? "slots-v1" : options.format;
    const version = await seedPipelineVersion(db, {
      projectId: f.projectId, version: 1, format, nodes: options.nodes ?? ["plan", "implement", "accept"],
      gates: options.gates ?? [], createdBy: f.userId,
    });
    const started = new Date(Date.now() - 60_000);
    const run = await db.pipelineRun.create({ data: {
      boardItemId: f.boardItemId, versionId: version.id, node: options.node ?? "accept",
      entryId: format ? "acceptance-entry" : null, createdAt: started, enteredAt: started,
    } });
    await db.boardItem.update({ where: { id: f.boardItemId }, data: { currentRunId: run.id } });
    await db.backlogItem.update({ where: { id: f.backlogItemId }, data: { removedAt: started, removedReason: "done" } });
    return { ...f, run };
  }
  return { db, second, item };
}

async function diagnose(db: PrismaClient, f: Fixture, runId: string, asOf = new Date()) {
  const [run] = await readItemRunsIn(db, f.projectId, f.userId, [runId], new Map(), false, asOf);
  return run;
}

function periodAround(at: Date, asOf: Date) {
  return { from: metricsLocalDay(new Date(at.getTime() - day)), until: metricsLocalDay(new Date(at.getTime() + day)), asOf };
}

async function closedReport(db: PrismaClient, f: Fixture & { run: { id: string } }, at: Date, completion: Date, closedAt: Date) {
  await db.pipelineRun.update({ where: { id: f.run.id }, data: { closedAt } });
  await db.boardItem.update({ where: { id: f.boardItemId }, data: { acceptedAt: at } });
  await db.transitionEvent.create({ data: {
    boardItemId: f.boardItemId, actor: "pipeline", actorId: f.run.id, note: `pipeline-completed:${f.run.id}`, at: completion,
  } });
  return db.report.create({ data: {
    boardItemId: f.boardItemId, actor: "main-loop", path: "fixture.md", commit: "abc1234", isAcceptance: true, at,
  } });
}

it("attributes a newly completed main-loop MCP report that omits runId", async t => {
  const { db, item } = scenarios(t);
  const f = await item();

  const response = await submitMcpReport(db, f);
  assert.ok(!response.isError);
  const report = await db.report.findFirstOrThrow({ where: { boardItemId: f.boardItemId } });
  const payload = JSON.parse(response.content[0].text);
  assert.deepEqual(Object.keys(payload).sort(), ["actor", "agentRunId", "at", "boardItemId", "commit", "id", "isAcceptance", "path", "qa"]);
  assert.deepEqual(payload, JSON.parse(JSON.stringify(report)));
  assert.equal(report.agentRunId, null);
  assert.equal(report.isAcceptance, true);
  const board = await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } });
  const run = await db.pipelineRun.findUniqueOrThrow({ where: { id: f.run.id } });
  assert.deepEqual(board.acceptedAt, report.at);
  assert.equal(board.currentRunId, run.id);
  assert.ok(run.closedAt);
  assert.equal(await db.agentRun.count({ where: { pipelineRunId: run.id } }), 0);
  const completed = await db.transitionEvent.findFirstOrThrow({ where: { boardItemId: board.id, note: `pipeline-completed:${run.id}` } });
  assert.equal(completed.actorId, run.id);
  const diagnosis = await diagnose(db, f, run.id, run.closedAt);
  assert.equal(diagnosis.acceptance, "confirmed", "the accepted MCP report must confirm its own run");
  assert.deepEqual(await db.pipelineAcceptanceLink.findUniqueOrThrow({ where: { reportId: report.id } }), {
    reportId: report.id, pipelineRunId: run.id, closedAt: run.closedAt,
  });
  assert.equal((await diagnose(db, f, run.id, new Date(run.closedAt.getTime() - 1))).acceptance, "unknown");
  const period = periodAround(report.at, new Date(run.closedAt.getTime() + 8 * day));
  assert.deepEqual((await readPipelineRunMetricsIn(db, period, [], true)).ended, { total: 1, completed: 1, eligible: 1, confirmed: 1 });

  const old = await item();
  const oldAt = old.run.createdAt;
  await closedReport(db, old, oldAt, oldAt, new Date(oldAt.getTime() + 1));
  assert.equal((await diagnose(db, old, old.run.id)).acceptance, "unknown");
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: old.run.id } }), 0);
  for (const sample of [f, old]) {
    const createdAt = new Date(sample.run.createdAt.getTime() - 30_000);
    await db.user.update({ where: { id: sample.userId }, data: { createdAt } });
    await db.project.update({ where: { id: sample.projectId }, data: { createdAt } });
  }

  const metrics = await readPipelineRunMetricsIn(db, period, [], true);
  assert.deepEqual(metrics.ended, { total: 2, completed: 2, eligible: 2, confirmed: 1 });
  const dashboard = await readDashboardPipelinesIn(db, period, null, []);
  assert.deepEqual(dashboard.period, { started: 2, ended: 2, completed: 2, eligible: 2, confirmed: 1 });
  const analytics = await readUsageActivationIn(db, period, []);
  assert.equal(analytics.journey.completed, 2);
  assert.equal(analytics.journey.accepted, 1);
  assert.ok(!JSON.stringify({ diagnosis, metrics, dashboard, analytics }).includes(report.id));
  assert.ok(!JSON.stringify({ diagnosis, metrics, dashboard, analytics }).includes(report.path));
});

it("serializes repeated legacy submissions without adding completions or acceptance links", async t => {
  const { db, second, item } = scenarios(t);
  const f = await item({ format: null });

  const responses = await Promise.all([submitMcpReport(db, f), submitMcpReport(second, f)]);
  assert.ok(responses.every(response => !response.isError));
  const links = await db.pipelineAcceptanceLink.findMany({ where: { pipelineRunId: f.run.id }, include: { report: true } });
  assert.equal(links.length, 1);
  assert.equal(await db.report.count({ where: { boardItemId: f.boardItemId, isAcceptance: true } }), 2);
  assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId, note: `pipeline-completed:${f.run.id}` } }), 1);
  assert.equal(await db.agentRun.count({ where: { pipelineRunId: f.run.id } }), 0);
  assert.equal((await diagnose(db, f, f.run.id)).acceptance, "confirmed");
});

it("keeps explicit AgentRun acceptance while rejecting foreign proof and reports after a recorded failure", async t => {
  const { db, item } = scenarios(t);
  const f = await item();
  const foreign = await item();
  const agent = await db.agentRun.create({ data: {
    projectId: f.projectId, agent: "main-loop", key: f.key, tokenId: "fixture", stepId: "report", pipelineRunId: f.run.id,
    pipelineEntryId: f.run.entryId,
  } });
  const board = createBoardService(db);
  assert.ok((await board.failAcceptance(f.projectId, { key: f.key, checks: [1], note: "synthetic failed check" }, "fixture")).ok);
  const before = await pipelineState(db, f.projectId);

  assert.ok((await submitMcpReport(db, f)).isError);
  assert.equal((await diagnose(db, f, f.run.id)).acceptance, "failed");
  assert.deepEqual(await pipelineState(db, f.projectId), before);
  assert.ok((await submitMcpReport(db, f, reportInput(f), foreign.userId)).isError);
  assert.ok((await submitMcpReport(db, foreign, { ...reportInput(foreign), runId: agent.id })).isError);
  assert.equal(await db.report.count({ where: { boardItemId: { in: [f.boardItemId, foreign.boardItemId] } } }), 0);

  const row = await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } });
  assert.ok((await board.retryAcceptance(f.projectId, { key: f.key, userId: f.userId, expectedUpdatedAt: row.updatedAt })).ok);
  assert.ok(!(await submitMcpReport(db, f, { ...reportInput(f), runId: agent.id })).isError);
  const report = await db.report.findFirstOrThrow({ where: { boardItemId: f.boardItemId } });
  assert.equal(report.agentRunId, agent.id);
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: f.run.id } }), 0);
  assert.equal((await diagnose(db, f, f.run.id)).acceptance, "confirmed");
});

it("writes no link from a gate, a nonfinal Accept step, or a pipeline without Accept", async t => {
  const { db, item } = scenarios(t);
  const gate = await item({ node: "before-accept", gates: ["before-accept"] });
  const nonfinal = await item({ nodes: ["plan", "implement", "accept", "doc-auditor"] });
  const noAccept = await item({ node: "implement", nodes: ["plan", "implement"] });

  assert.ok(!(await submitMcpReport(db, gate)).isError);
  assert.ok(!(await submitMcpReport(db, nonfinal)).isError);
  assert.ok((await submitMcpReport(db, noAccept)).isError);
  const runs = await db.pipelineRun.findMany({ where: { id: { in: [gate.run.id, nonfinal.run.id, noAccept.run.id] } } });
  assert.deepEqual(runs.map(run => [run.node, run.closedAt]).sort(), [["before-accept", null], ["doc-auditor", null], ["implement", null]]);
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: { in: runs.map(run => run.id) } } }), 0);
  assert.equal(await db.report.count({ where: { boardItemId: noAccept.boardItemId } }), 0);
});

it("keeps an acceptance link valid only for its recorded closure when a run reopens", async t => {
  const { db, item } = scenarios(t);
  const f = await item();
  const board = createBoardService(db);
  assert.ok(!(await submitMcpReport(db, f)).isError);
  const saved = await db.pipelineAcceptanceLink.findFirstOrThrow({ where: { pipelineRunId: f.run.id } });
  const row = await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } });

  assert.ok((await board.transition(f.projectId, { key: f.key, to: "implementing", result: "Reopen fixture" }, {
    actor: "human", actorRef: f.userId, channel: "web", expectedUpdatedAt: row.updatedAt,
  })).ok);
  const reopened = await db.pipelineRun.findUniqueOrThrow({ where: { id: f.run.id } });
  assert.equal(reopened.closedAt, null);
  assert.equal((await diagnose(db, f, f.run.id)).acceptance, "unknown");
  await db.pipelineRun.update({ where: { id: f.run.id }, data: { closedAt: new Date(saved.closedAt.getTime() + 1) } });
  assert.equal((await diagnose(db, f, f.run.id)).acceptance, "unknown");

  await db.pipelineRun.update({ where: { id: f.run.id }, data: { node: "accept", closedAt: null } });
  await db.boardItem.update({ where: { id: f.boardItemId }, data: { status: "done" } });
  assert.ok(!(await submitMcpReport(db, f)).isError);
  const latest = await db.pipelineRun.findUniqueOrThrow({ where: { id: f.run.id } });
  const links = await db.pipelineAcceptanceLink.findMany({ where: { pipelineRunId: f.run.id }, orderBy: { closedAt: "asc" } });
  assert.equal(links.length, 2);
  assert.deepEqual(links[0], saved);
  assert.deepEqual(links[1].closedAt, latest.closedAt);
  assert.ok(links[1].closedAt > saved.closedAt);
  assert.equal((await diagnose(db, f, f.run.id)).acceptance, "confirmed");
});

it("discards a stored link if the report board, purpose, actor, or time does not match", async t => {
  const { db, item } = scenarios(t);
  const f = await item();
  const foreign = await item();
  assert.ok(!(await submitMcpReport(db, f)).isError);
  const link = await db.pipelineAcceptanceLink.findFirstOrThrow({ where: { pipelineRunId: f.run.id }, include: { report: true } });
  const report = link.report;
  const match = () => diagnose(db, f, f.run.id, link.closedAt);

  for (const data of [
    { boardItemId: foreign.boardItemId }, { actor: "dev" }, { isAcceptance: false },
    { at: new Date(f.run.createdAt.getTime() - 1) }, { at: new Date(link.closedAt.getTime() + 1) },
  ]) {
    await db.report.update({ where: { id: report.id }, data });
    assert.equal((await match()).acceptance, "unknown");
    await db.report.update({ where: { id: report.id }, data: {
      boardItemId: f.boardItemId, actor: "main-loop", isAcceptance: true, at: report.at,
    } });
  }

  for (const at of [f.run.createdAt, link.closedAt]) {
    await db.report.update({ where: { id: report.id }, data: { at } });
    assert.equal((await match()).acceptance, "confirmed");
  }
  assert.equal(await diagnose(db, foreign, f.run.id), undefined);
});

it("counts an explicitly linked report just inside 168 hours and excludes the cutoff itself", async t => {
  const { db, item } = scenarios(t);
  const f = await item();
  const joined = new Date("2020-06-15T02:00:00.000Z");
  const cutoff = new Date(joined.getTime() + 7 * day);
  const before = new Date(cutoff.getTime() - 1);
  const closedAt = new Date(cutoff.getTime() + 1);
  await db.user.update({ where: { id: f.userId }, data: { createdAt: joined } });
  await db.project.update({ where: { id: f.projectId }, data: { createdAt: joined } });
  await db.pipelineRun.update({ where: { id: f.run.id }, data: { createdAt: joined, enteredAt: joined } });
  const report = await closedReport(db, f, before, before, closedAt);
  await db.pipelineAcceptanceLink.create({ data: { reportId: report.id, pipelineRunId: f.run.id, closedAt } });
  const period = periodAround(joined, closedAt);
  const journey = () => readUsageActivationIn(db, period, []);

  assert.equal((await journey()).journey.accepted, 1);
  await db.report.update({ where: { id: report.id }, data: { at: cutoff } });
  assert.equal((await journey()).journey.completed, 1);
  assert.equal((await journey()).journey.accepted, 0);
  assert.equal((await diagnose(db, f, f.run.id, closedAt)).acceptance, "confirmed");
});

it("preserves the report and completion when PostgreSQL rejects the optional link write", async t => {
  const { db, item } = scenarios(t);
  const f = await item();
  let foreignKeyError: unknown;
  const dbWithLinkFault = db.$extends({ query: { pipelineAcceptanceLink: { async create({ args, query }) {
    try {
      return await query({ ...args, data: { reportId: "missing-fixture-report", pipelineRunId: f.run.id, closedAt: new Date() } });
    } catch (error) {
      foreignKeyError = error;
      throw error;
    }
  } } } }) as unknown as PrismaClient;

  const result = await createBoardService(dbWithLinkFault).submitReport(f.projectId, reportInput(f), "fixture");
  assert.ok(result.ok);
  assert.ok(foreignKeyError && typeof foreignKeyError === "object" && "code" in foreignKeyError);
  assert.equal(foreignKeyError.code, "P2003");
  const board = await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId }, include: { run: true, reports: true, events: true } });
  assert.deepEqual(board.reports.map(report => report.id), [result.item.id]);
  assert.deepEqual(board.acceptedAt, result.item.at);
  assert.ok(board.run?.closedAt);
  assert.equal(board.events.filter(event => event.note === `pipeline-completed:${f.run.id}`).length, 1);
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: f.run.id } }), 0);
  assert.equal((await diagnose(db, f, f.run.id)).acceptance, "unknown");
});

async function submitWhileLinkTableLocked(
  db: PrismaClient,
  second: PrismaClient,
  f: Fixture,
  mode: "share" | "row-exclusive",
  verify: (response: ReportResponse) => Promise<void>,
) {
  const ready = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const holder = second.$transaction(async tx => {
    if (mode === "share") await tx.$executeRaw`LOCK TABLE "PipelineAcceptanceLink" IN SHARE MODE NOWAIT`;
    else await tx.$executeRaw`LOCK TABLE "PipelineAcceptanceLink" IN ROW EXCLUSIVE MODE NOWAIT`;
    const [backend] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    ready.resolve(backend.pid);
    await release.promise;
  }, { timeout: 10_000 });
  void holder.catch(ready.reject);

  let submission: Promise<ReportResponse> | undefined;
  let watching = true;
  try {
    const holderPid = await ready.promise;
    submission = submitMcpReport(db, f);
    const watch = async () => {
      const deadline = performance.now() + 4_000;
      while (watching && performance.now() < deadline) {
        const [state] = await db.$queryRaw<{ blocked: boolean }[]>`
          SELECT EXISTS (
            SELECT 1 FROM pg_locks
            WHERE locktype = 'relation' AND relation = '"PipelineAcceptanceLink"'::regclass
              AND mode = 'RowExclusiveLock' AND NOT granted AND ${holderPid} = ANY(pg_blocking_pids(pid))
          ) AS blocked`;
        assert.equal(state.blocked, false, "the optional link must not delay the original report");
        await new Promise<void>(resolve => setTimeout(resolve, 10));
      }
      assert.equal(watching, false, "the original report did not finish while the relation lock was held");
    };
    const response = await Promise.race([submission, watch()]);
    assert.ok(response);
    watching = false;
    await verify(response);
  } finally {
    watching = false;
    release.resolve();
    try {
      await holder;
    } finally {
      await submission?.catch(() => {});
    }
  }
}

it("commits the original acceptance while another connection blocks the optional link", async t => {
  const { db, second, item } = scenarios(t);
  const blocked = await item();
  await submitWhileLinkTableLocked(db, second, blocked, "share", async response => {
    assert.ok(!response.isError);
    const board = await db.boardItem.findUniqueOrThrow({
      where: { id: blocked.boardItemId }, include: { run: true, reports: true, events: true },
    });
    assert.equal(board.reports.length, 1);
    assert.equal(board.reports[0].isAcceptance, true);
    assert.deepEqual(board.acceptedAt, board.reports[0].at);
    assert.equal(board.run?.id, blocked.run.id);
    assert.ok(board.run.closedAt);
    assert.equal(board.events.filter(event =>
      event.actorId === blocked.run.id && event.note === `pipeline-completed:${blocked.run.id}`).length, 1);
    assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: blocked.run.id } }), 0);
    assert.equal((await diagnose(db, blocked, blocked.run.id)).acceptance, "unknown");
  });
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: blocked.run.id } }), 0);

  const next = await item();
  assert.ok(!(await submitMcpReport(db, next)).isError);
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: next.run.id } }), 1);
  assert.equal((await diagnose(db, next, next.run.id)).acceptance, "confirmed");
});

it("writes the optional acceptance link alongside another transaction's compatible write lock", async t => {
  const { db, second, item } = scenarios(t);
  const f = await item();
  await submitWhileLinkTableLocked(db, second, f, "row-exclusive", async response => {
    assert.ok(!response.isError);
    assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: f.run.id } }), 1);
    assert.equal((await diagnose(db, f, f.run.id)).acceptance, "confirmed");
  });
});

it("rolls back the link together with the originating report, board, and completion if the outer transaction fails", async t => {
  const { db, item } = scenarios(t);
  const f = await item();
  const before = await pipelineState(db, f.projectId);
  const dbWithCommitFault = new Proxy(db, {
    get(target, property, receiver) {
      if (property !== "$transaction") return Reflect.get(target, property, receiver);
      return (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: { timeout?: number }) => target.$transaction(async tx => {
        const result = await work(tx);
        const link = await tx.pipelineAcceptanceLink.findFirstOrThrow({ where: { pipelineRunId: f.run.id } });
        assert.deepEqual(await tx.report.findUniqueOrThrow({ where: { id: link.reportId } }), (result as { item: unknown }).item);
        throw new Error("fixture outer failure");
      }, options);
    },
  });

  await assert.rejects(createBoardService(dbWithCommitFault).submitReport(f.projectId, reportInput(f), "fixture"), /fixture outer failure/);
  assert.deepEqual(await pipelineState(db, f.projectId), before);
  assert.equal(await db.report.count({ where: { boardItemId: f.boardItemId } }), 0);
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: f.run.id } }), 0);
});

it("cascades the optional link when either source is deleted", async t => {
  const { db, item } = scenarios(t);
  const first = await item();
  const second = await item();
  for (const f of [first, second]) assert.ok(!(await submitMcpReport(db, f)).isError);
  const byReport = await db.pipelineAcceptanceLink.findFirstOrThrow({ where: { pipelineRunId: first.run.id } });
  const byRun = await db.pipelineAcceptanceLink.findFirstOrThrow({ where: { pipelineRunId: second.run.id } });

  await db.report.delete({ where: { id: byReport.reportId } });
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: first.run.id } }), 0);
  assert.equal(await db.pipelineRun.count({ where: { id: first.run.id } }), 1);
  await db.pipelineRun.delete({ where: { id: byRun.pipelineRunId } });
  assert.equal(await db.pipelineAcceptanceLink.count({ where: { pipelineRunId: second.run.id } }), 0);
  assert.equal(await db.report.count({ where: { id: byRun.reportId } }), 1);
});
