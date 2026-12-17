import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { readModelReplayIn, withModelTool } from "@/server/pipeline/api";
import { routingIdentity } from "@harness/app-core/pipeline/model-policy.mjs";
import { cursorTransaction } from "./run-service";
import type { NextDeps } from "./next";
import type { NextInput, NextOutput } from "./next";
import type { ServerResult } from "../result";

function fixture({ casFails = false, auditFails = false, kind = "item", version = { format: "slots-v1", nodes: ["plan", "implement", "accept"] } }: {
  casFails?: boolean; auditFails?: boolean; kind?: "item" | "work" | "legacy"; version?: { format: string | null; nodes: string[]; recipePins?: Prisma.JsonValue };
} = {}) {
  const records: unknown[] = [];
  const locks: string[] = [];
  const bindings: unknown[] = [];
  let step = "verify";
  let revision = 0;
  const agent = kind === "work" ? "work-assigner" : "dev";
  const key = kind === "work" ? null : "KEY";
  const pipeline = { id: "pipeline", entryId: kind === "legacy" ? null : "entry", node: "implement", closedAt: null, boardItemId: "item", version, boardItem: { projectId: "project", agent: "dev", backlogItemId: "backlog", backlogItem: { key: "KEY" }, status: "implementing", discardedAt: null } };
  const work = { id: "pipeline", entryId: "entry", node: "assign-work", projectId: "project", closedAt: null, version };
  const run = () => ({ id: "agent-run", projectId: "project", agent, key, pipelineRunId: kind === "item" ? "pipeline" : null, pipelineEntryId: kind === "item" ? "entry" : null, workRunId: kind === "work" ? "pipeline" : null, workEntryId: kind === "work" ? "entry" : null, stepId: step, revision, refused: 0, closedAt: null });
  const tx = {
    templateChannel: { findUniqueOrThrow: async () => ({ mode: "legacy" }) },
    $queryRaw: async (parts: TemplateStringsArray) => {
      const sql = parts.join("?");
      locks.push(sql);
      return sql.includes('FROM "Workspace"') ? [{ id: "workspace" }] : [];
    },
    project: { findUniqueOrThrow: async () => ({ ownerUserId: "owner" }), findUnique: async () => ({ ownerUserId: "owner", repoOwner: "repo", available: true, ownerUser: { subscription: { plan: "max" } } }) },
    workspace: { findMany: async () => [{ agent: "dev" }], findFirst: async () => ({ id: "workspace" }) },
    pipelineRecipeBinding: { findFirst: async (args: unknown) => { bindings.push(args); return null; } },
    pipelineRun: { findUnique: async () => pipeline },
    pipelineWorkRun: { findUnique: async () => kind === "work" ? work : null },
    boardItem: { findFirst: async () => ({ id: "item", ...(kind === "legacy" ? { run: pipeline } : {}) }) },
    agentRun: { findFirst: async () => run(), findUnique: async () => run(), findUniqueOrThrow: async () => run(), updateMany: async () => { if (casFails) return { count: 0 }; step = "report"; revision++; return { count: 1 }; } },
    agentRunStep: { create: async (args: unknown) => { if (auditFails) throw new Error("audit failure"); records.push(args); } },
  };
  const client = { $transaction: async (work: (db: typeof tx) => Promise<ServerResult<NextOutput>>) => {
    const before = records.length;
    const beforeStep = step, beforeRevision = revision;
    try { return await work(tx); } catch (error) { records.splice(before); step = beforeStep; revision = beforeRevision; throw error; }
  } } as unknown as PrismaClient;
  const execute = cursorTransaction(client, {} as NextDeps);
  let called = 0;
  return { records, locks, bindings, run, called: () => called, invoke: (input: NextInput, requestedKey: string | null = key) => execute({ projectId: "project", tokenId: "token" }, input, requestedKey, async (deps) => {
    called++;
    const committed = await deps.commitOutcome({ scope: { projectId: "project", tokenId: "token" }, agent, key, receipt: input.receipt!, outcome: "ok", note: null, destination: { kind: "step", stepId: "report" } });
    if (committed.kind !== "accepted") return { ok: false, reason: "stale: cursor claim lost" };
    return { ok: true, item: { done: false, step: "report", instruction: "Report", finish: "Finish", receipt: { runId: committed.run.id, revision: committed.run.revision, stepId: committed.run.stepId } } };
  }) };
}
const claim: NextInput = { agent: "dev", entry: { runId: "pipeline", entryId: "entry", slotId: "implement" }, agentRunId: "agent-run", stepId: "verify", receipt: { runId: "agent-run", revision: 0, stepId: "verify" }, outcome: "ok" };

const workClaim: NextInput = { ...claim, agent: "work-assigner", entry: { runId: "pipeline", entryId: "entry", slotId: "assign-work" } };
const legacyClaim: NextInput = { agent: "dev", stepId: "verify", receipt: claim.receipt, outcome: "ok" };

it("refuses unsupported pinned work and item executions before issuing or recording a receipt", async () => {
  const cases = [
    { kind: "work", claim: workClaim, format: "future", nodes: ["assign-work", "plan"], reason: /Unsupported pipeline format/ },
    { kind: "work", claim: workClaim, format: "slots-v1", nodes: ["assign-work", "normalize-copy"], reason: /Unsupported pipeline step/ },
    { kind: "item", claim, format: "slots-v1", nodes: ["implement", "normalize-copy"], reason: /Unsupported pipeline step/ },
    { kind: "legacy", claim: legacyClaim, format: null, nodes: ["implement", "normalize-copy"], reason: /Unsupported pipeline step/ },
  ] as const;
  for (const { kind, claim: input, format, nodes, reason } of cases) {
    for (const request of [input, { agent: input.agent, entry: input.entry }]) {
      const f = fixture({ kind, version: { format, nodes: [...nodes] } });
      const result = await f.invoke(request);
      assert.ok(!result.ok);
      assert.match(result.reason, reason);
      assert.equal(f.called(), 0);
      assert.equal(f.run().revision, 0);
      assert.deepEqual(f.records, []);
    }
  }
});

it("checks current project binding before issuing or recording a shared step receipt", async () => {
  const pin = { pipelineId: "project-link", ref: { id: "shared", revision: 1 } };
  for (const request of [claim, { agent: claim.agent, entry: claim.entry }]) {
    const f = fixture({ version: { format: "slots-v1", nodes: ["plan", "implement", "accept"], recipePins: [pin] } });
    assert.deepEqual(await f.invoke(request), { ok: false, reason: "A shared recipe revision or project binding is no longer available." });
    assert.deepEqual(f.bindings, [{ where: { pipelineId: "project-link", recipeId: "shared", revokedAt: null, pipeline: { projectId: "project" } }, select: { pipelineId: true } }]);
    assert.equal(f.called(), 0);
    assert.equal(f.run().revision, 0);
    assert.deepEqual(f.records, []);
  }
});

it("keeps direct receipts for supported project work and unbound legacy development", async () => {
  const work = fixture({ kind: "work", version: { format: "slots-v1", nodes: ["assign-work", "plan", "implement", "accept"] } });
  const legacy = fixture({ kind: "legacy", version: { format: null, nodes: ["plan", "implement", "accept"] } });
  for (const [f, input] of [[work, workClaim], [legacy, legacyClaim]] as const) {
    const result = await f.invoke(input);
    assert.ok(result.ok && !result.item.done);
    assert.equal(result.item.receipt.revision, 1);
    assert.equal(f.records.length, 1);
  }
});

it("keeps historical exact replays for compatible versions and refuses receipts for unsupported stored versions", async () => {
  const scope = { projectId: "project", tokenId: "token" };
  const secret = "a".repeat(64);
  const proof = { id: "attempt", callId: "operation", secret };
  const input = { agent: workClaim.agent, entry: workClaim.entry };
  const response = { ok: true, item: { done: true } };
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const stored = { inputHash: hash(routingIdentity(["agent_next", input])), result: response };
  const replay = (nodes: string[]) => {
    const tx = {
      modelAttempt: { findUnique: async () => ({ ...scope, runKind: "work", runId: "pipeline", proofHash: hash(secret) }) },
      modelWriteReceipt: { findUnique: async () => stored },
      pipelineWorkRun: { findFirst: async () => ({ id: "pipeline", node: "assign-work", entryId: "entry", closedAt: new Date(0),
        version: { format: "slots-v1", nodes } }) },
    } as unknown as Prisma.TransactionClient;
    return withModelTool(scope, "agent_next", { ...input, modelProof: proof }, () => readModelReplayIn(tx, scope.projectId));
  };
  assert.deepEqual(await replay(["assign-work", "plan"]), stored);
  await assert.rejects(replay(["assign-work", "normalize-copy"]), /Unsupported pipeline step/);
});

it("identifies an omitted item key without changing the cursor and accepts the same receipt with its key", async () => {
  const f = fixture();
  const missing = await f.invoke(claim, null);
  assert.ok(!missing.ok); assert.match(missing.reason, /requires key KEY/);
  assert.equal(f.records.length, 0); assert.equal(f.called(), 0); assert.equal(f.run().revision, 0);
  assert.ok((await f.invoke(claim, "KEY")).ok); assert.equal(f.records.length, 1);
});

it("stale entry, run and step claims fail before every write", async () => {
  for (const input of [
    { ...claim, receipt: undefined }, { ...claim, stepId: "implement" }, { ...claim, agentRunId: "old-run" },
    { ...claim, receipt: { ...claim.receipt!, revision: 1 } },
    { ...claim, receipt: { ...claim.receipt!, stepId: "implement" }, stepId: undefined },
    { ...claim, entry: { ...claim.entry!, entryId: "old-entry" } },
    { ...claim, entry: { ...claim.entry!, slotId: "plan" } },
  ]) {
    const f = fixture();
    assert.equal((await f.invoke(input)).ok, false);
    assert.equal(f.called(), 0);
    assert.equal(f.records.length, 0);
  }
});

it("logs which check made a call stale while the agent keeps the same stale reason", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const cases: [NextInput, string][] = [
    [{ ...claim, receipt: undefined }, "outcome-without-receipt"],
    [{ ...claim, entry: { ...claim.entry!, entryId: "old-entry" } }, "pipeline-entry-replaced"],
    [{ ...claim, entry: { ...claim.entry!, slotId: "plan" } }, "pipeline-node-moved"],
    [{ ...claim, receipt: { ...claim.receipt!, revision: 1 } }, "claim-not-open-run"],
  ];

  for (const [input, check] of cases) {
    const result = await fixture().invoke(input);

    assert.ok(!result.ok);
    assert.equal(result.reason, "stale: call pipeline_next and agent_next without outcome; do not resubmit old work with new ids");
    const [label, details] = warn.mock.calls.at(-1)!.arguments as [string, Record<string, unknown>];
    assert.equal(label, "agent_next: stale");
    assert.deepEqual(details, { check, projectId: "project", agent: "dev", key: "KEY", slot: input.entry!.slotId, outcome: input.outcome ?? null });
  }
  assert.equal(warn.mock.callCount(), cases.length);
});

it("locks owner, pipeline, then agent and echoes the same binding", async () => {
  const f = fixture();
  const result = await f.invoke(claim);
  assert.ok(result.ok);
  assert.deepEqual(result.item.entry, claim.entry);
  assert.equal(result.item.agentRunId, claim.agentRunId);
  assert.match(f.locks[0], /User/); assert.match(f.locks[1], /PipelineRun/); assert.match(f.locks[2], /AgentRun/);
  assert.equal(f.records.length, 1);
  assert.ok(!result.item.done);
  assert.equal(result.item.receipt.revision, 1);
  assert.deepEqual(f.records[0], { data: { runId: "agent-run", stepId: "verify", outcome: "ok", note: null, callerTokenId: "token", receiptRevision: 0, accepted: true } });
});
it("cursor CAS failure rolls the preceding ledger append back", async () => {
  const f = fixture({ casFails: true });
  assert.equal((await f.invoke(claim)).ok, false);
  assert.equal(f.records.length, 0);
});
it("audit failure rolls back the receipt revision and cursor claim", async () => {
  const f = fixture({ auditFails: true });
  await assert.rejects(f.invoke(claim), /audit failure/);
  assert.equal(f.run().revision, 0);
  assert.equal(f.run().stepId, "verify");
  assert.equal(f.records.length, 0);
});

function closedRun({ stepId, status, event }: { stepId: string; status: string; event: { from: string; to: string } | null }) {
  const closedAt = new Date("2026-10-20T08:00:21.945Z");
  const slotId = stepId === "hold" ? "implement" : "plan";
  const run = { id: "agent-run", projectId: "project", agent: "dev", key: "KEY", pipelineRunId: "pipeline", pipelineEntryId: "entry", stepId, revision: 0, refused: 0, closedAt };
  const asked: { from?: string; to: string }[] = [];
  const tx = {
    templateChannel: { findUniqueOrThrow: async () => ({ mode: "legacy" }) },
    $queryRaw: async () => [],
    project: { findUniqueOrThrow: async () => ({ ownerUserId: "owner" }), findUnique: async () => ({ ownerUserId: "owner", repoOwner: "repo", available: true, ownerUser: { subscription: { plan: "max" } } }) },
    workspace: { findMany: async () => [{ agent: "dev" }] },
    pipelineRun: { findUnique: async () => ({ id: "pipeline", entryId: "entry", node: slotId, closedAt: null, boardItemId: "item", version: { format: "slots-v1", nodes: ["plan", "implement", "accept"] }, boardItem: { projectId: "project", agent: "dev", backlogItemId: "backlog", backlogItem: { key: "KEY" }, status, discardedAt: null } }) },
    boardItem: { findFirst: async () => ({ id: "item" }) },
    transitionEvent: { findFirst: async ({ where }: { where: { boardItemId: string; from?: string; to: string; at: Date } }) => {
      asked.push({ ...(where.from === undefined ? {} : { from: where.from }), to: where.to });
      const matches = event !== null && where.boardItemId === "item" && where.to === event.to && (where.from === undefined || where.from === event.from) && where.at.getTime() === closedAt.getTime();
      return matches ? { id: "event" } : null;
    } },
    agentRun: { findFirst: async ({ where }: { where: { closedAt?: null } }) => (where.closedAt === null ? null : run), findUnique: async () => run },
  };
  const client = { $transaction: async (work: (db: typeof tx) => Promise<ServerResult<NextOutput>>) => work(tx) } as unknown as PrismaClient;
  const execute = cursorTransaction(client, {} as NextDeps);
  let reached = 0;
  const invoke = (outcome: NonNullable<NextInput["outcome"]>) => execute({ projectId: "project", tokenId: "token" }, {
    agent: "dev", entry: { runId: "pipeline", entryId: "entry", slotId }, agentRunId: "agent-run", stepId,
    receipt: { runId: "agent-run", revision: 0, stepId }, outcome,
  }, "KEY", async () => { reached++; return { ok: true, item: { done: true, step: stepId, instruction: "", receipt: { runId: "agent-run", revision: 1, stepId } } }; });
  return { invoke, asked, reached: () => reached };
}

it("accepts the final outcome of a plan step the dev closed by putting the item on hold", async () => {
  const f = closedRun({ stepId: "plan", status: "on_hold", event: { from: "planning", to: "on_hold" } });
  assert.ok((await f.invoke("ok")).ok);
  assert.equal(f.reached(), 1);
  assert.deepEqual(f.asked, [{ from: "planning", to: "on_hold" }]);
});
it("still accepts the final outcome after plan submission and after the hold step", async () => {
  const submitted = closedRun({ stepId: "plan", status: "in_review", event: { from: "planning", to: "in_review" } });
  assert.ok((await submitted.invoke("ok")).ok);
  assert.deepEqual(submitted.asked, [{ from: "planning", to: "in_review" }]);
  const held = closedRun({ stepId: "hold", status: "on_hold", event: { from: "implementing", to: "on_hold" } });
  assert.ok((await held.invoke("ok")).ok);
  assert.deepEqual(held.asked, [{ to: "on_hold" }]);
});
it("refuses a closed plan run when the board does not show that run's hold", async () => {
  for (const [label, f, outcome] of [
    ["no planning → on_hold transition at the run's close", closedRun({ stepId: "plan", status: "on_hold", event: null }), "ok"],
    ["resumed since the hold", closedRun({ stepId: "plan", status: "planning", event: { from: "planning", to: "on_hold" } }), "ok"],
    ["handoff is not terminal evidence", closedRun({ stepId: "plan", status: "on_hold", event: { from: "planning", to: "on_hold" } }), "handoff"],
  ] as const) {
    const result = await f.invoke(outcome);
    assert.equal(result.ok, false, label);
    assert.match(result.ok ? "" : result.reason, /^stale:/, label);
    assert.equal(f.reached(), 0, label);
  }
});
