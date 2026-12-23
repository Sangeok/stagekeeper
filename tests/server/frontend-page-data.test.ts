import assert from "node:assert/strict";
import { it } from "node:test";
import { isValidElement } from "react";
import type * as Detail from "@/fsd/pages/board-item/index.server";
import type * as Backlog from "@/fsd/pages/project-backlog/index.server";
import type { loadPipelineCatalog } from "@/server/pipeline/api";
import { readBacklogQuery } from "@/fsd/shared/routes/project";
import { turnItemOf } from "@/fsd/widgets/turn-banner/model/turn";
import { loadModule } from "./fixtures/load-module";

const detailPath = "src/fsd/pages/board-item/api/board-item-page.server.ts";
const backlogPath = "src/fsd/pages/project-backlog/api/project-backlog-page.server.ts";
const at = new Date("2026-10-01T01:02:03.000Z");
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const decision = { contextKey: "context", policy: "Oldest first", criterion: "Ready", readiness: "Ready", assignmentReason: "Owns web", evidence: [{ key: "K-1", quote: "Evidence" }], comparisons: [], uncertainties: [] };
const row = {
  id: "board", backlogItem: { key: "K-1", title: "Item title", area: "web" }, agent: "dev", status: "done", reason: "Evidence",
  selectionDecision: decision, results: ["Result"], validation: null, proposedOn: at, acceptedAt: null, updatedAt: at,
  acceptanceFailures: [{ id: "failure", checks: [3], note: "Check", path: null, commit: null, at }],
  planPath: "docs/plan.md", planCommit: "abc",
  events: [{ id: "event", at, actor: "human", channel: null, from: "planning", to: "in_review", note: "pipeline-changed:a:b" }],
  reports: [{ id: "report", at, actor: "dev", path: "docs/report.md", commit: "def", isAcceptance: false }],
};

const graph = { nodes: ["assign-work", "plan", "implement", "accept"], gates: ["before-plan"] };
const created = { id: "created", at, actor: "human", channel: "web", from: null, to: "proposed", note: null };
type PipelineCatalog = Awaited<ReturnType<typeof loadPipelineCatalog>>;

function detailFixture({ missing = false, plan = "free", failure, emptyEvidence = false, owner = false }: { missing?: boolean; plan?: string; failure?: Error; emptyEvidence?: boolean; owner?: boolean } = {}) {
  const calls: string[] = [];
  const cutoff: (Date | null)[] = [];
  const db = {};
  const current = loadModule<typeof Detail>(detailPath, {
    "@/server/db": { prisma: db },
    "@/server/projects/api.server": {
      projectAccess: async (id: string) => { assert.equal(id, "trusted"); calls.push("access"); if (failure) throw failure; return { available: false }; },
      planForProject: async () => { calls.push("plan"); return plan; },
      loadProjectRepository: async () => { calls.push("repository"); return { owner: "owner", repo: "repo", branch: "main" }; },
    },
    "@/server/pipeline/api.server": {
      getWithHistory: async (id: string, key: string, since: Date | null) => {
        assert.equal(id, "trusted"); assert.equal(key, "K-1"); cutoff.push(since); calls.push("row");
        return missing ? null : emptyEvidence ? { ...row, planPath: null, selectionDecision: { invalid: true }, acceptanceFailures: [], reports: [], events: [] }
          : owner ? { ...row, selectionDecision: null, events: [created, ...row.events] } : row;
      },
      hasHistoryBefore: async (_project: string, id: string, since: Date | null) => {
        assert.equal(id, "board"); assert.equal(since, cutoff[0]); calls.push("truncated"); return true;
      },
    },
    "@/server/pipeline/api": {
      loadItemPipelineView: async () => { calls.push("pipeline"); return { pipelineId: "current", name: "Current", canChange: true, runState: "running", version: 7, graph, cursor: "accept" }; },
      loadExecutionFacts: async (_db: unknown, id: string, items: unknown) => {
        assert.equal(id, "trusted"); assert.deepEqual(json(items), [{ id: "board", key: "K-1", agent: "dev", updatedAt: at.toISOString() }]); calls.push("execution");
        return [{ boardItemId: "board", cursorNode: "accept", activityDispatched: false, turnDispatched: false, activeAt: null, handoff: null }];
      },
      loadPipelineCatalog: async (client: unknown, id: string): Promise<PipelineCatalog> => {
        assert.equal(client, db); assert.equal(id, "trusted"); calls.push("choices");
        return { rules: {}, pipelines: [
          { id: "current", name: "Current", isDefault: true, nodes: graph.nodes, runnable: true },
          { id: "fragment", name: "Fragment", isDefault: false, nodes: ["plan"], runnable: false },
          { id: "next", name: "Next", isDefault: false, nodes: graph.nodes, runnable: true },
        ] };
      },
      loadPipelineChanges: async (_db: unknown, id: string, notes: unknown) => {
        assert.equal(id, "trusted"); assert.deepEqual(json(notes), emptyEvidence ? [] : owner ? [null, "pipeline-changed:a:b"] : ["pipeline-changed:a:b"]); calls.push("changes");
        return { "pipeline-changed:a:b": { fromName: "Before", toName: "After" } };
      },
    },
    "@/server/runners/api.server": { readRunnerState: async (id: string) => { assert.equal(id, "trusted"); calls.push("runner"); return { runner: { client: "codex" } }; } },
    "@/fsd/widgets/turn-banner": { turnItemOf },
  });
  return { ...current, calls, cutoff };
}

it("projects the complete detail record without losing dates, optional evidence or current pipeline filtering", async () => {
  const fixture = detailFixture();
  const data = await fixture.loadBoardItemPage("trusted", "K-1");
  assert.ok(data);
  assert.equal(data.canWrite, false);
  assert.deepEqual(json(data.pipelineChoices), [{ id: "next", name: "Next" }]);
  assert.equal(data.item.proposedOn, at);
  assert.equal(data.item.acceptanceFailure?.at, at);
  const { docs, now, ...item } = data.item;
  assert.ok(Date.parse(now) >= at.getTime());
  assert.deepEqual(json(item), {
    id: "board", pipeline: { pipelineId: "current", name: "Current", canChange: true, runState: "running", version: 7, graph, cursor: "accept" },
    turn: { key: "K-1", status: "done", agent: "dev", accepted: false, acceptanceFailed: true, handoff: null, gate: null, node: "accept", dispatched: false, activeAt: null, updatedAt: at.toISOString() },
    origin: "assign-work", client: "codex",
    key: "K-1", title: "Item title", area: "web", agent: "dev", status: "done", reason: "Evidence", selectionDecision: decision,
    results: ["Result"], validation: null, proposedOn: at.toISOString(), acceptedAt: null,
    acceptanceFailure: { id: "failure", checks: [3], note: "Check", path: null, commit: null, at: at.toISOString() },
    updatedAt: at.toISOString(),
    events: [{ id: "event", at: at.toISOString(), actor: "human", channel: null, from: "planning", to: "in_review", note: "pipeline-changed:a:b", pipelineChange: { fromName: "Before", toName: "After" } }],
    reports: [{ id: "report", at: at.toISOString(), actor: "dev", path: "docs/report.md", commit: "def", isAcceptance: false, acceptedAt: null }],
    repo: { owner: "owner", repo: "repo", branch: "main" }, historyTruncated: true,
  });
  assert.equal(docs.length, 2);
  assert.deepEqual(json(docs[0]), { id: "plan", label: "Plan", path: "docs/plan.md", href: "https://github.com/owner/repo/blob/abc/docs/plan.md" });
  assert.equal(docs[1].href, "https://github.com/owner/repo/blob/def/docs/report.md");
  assert.deepEqual(fixture.calls, ["access", "plan", "repository", "row", "pipeline", "choices", "changes", "execution", "runner", "truncated"]);
  assert.ok(fixture.cutoff[0] instanceof Date);
});

it("returns missing detail before downstream reads, skips unlimited-history checks and propagates query failures", async () => {
  const missing = detailFixture({ missing: true });
  assert.equal(await missing.loadBoardItemPage("trusted", "K-1"), null);
  assert.deepEqual(missing.calls, ["access", "plan", "repository", "row"]);
  const unlimited = detailFixture({ plan: "pro" });
  const data = await unlimited.loadBoardItemPage("trusted", "K-1");
  assert.equal(unlimited.cutoff[0], null); assert.equal(data?.item.historyTruncated, false);
  assert.ok(!unlimited.calls.includes("truncated"));
  const empty = await detailFixture({ emptyEvidence: true }).loadBoardItemPage("trusted", "K-1");
  assert.ok(empty);
  assert.equal(empty.item.selectionDecision, null); assert.equal(empty.item.acceptanceFailure, null);
  assert.deepEqual(json([empty.item.docs, empty.item.events, empty.item.reports]), [[], [], []]);
  assert.equal(empty.item.origin, null);
  assert.equal((await detailFixture({ owner: true }).loadBoardItemPage("trusted", "K-1"))?.item.origin, "owner");
  const failure = new Error("query unavailable");
  const failed = detailFixture({ failure });
  await assert.rejects(failed.loadBoardItemPage("trusted", "K-1"), error => error === failure);
  assert.deepEqual(failed.calls, ["access"]);
});

it("keeps backlog row order, removed/edit values, assignees and type-based defaults without changing author attribution", async () => {
  const calls: string[] = [];
  const items = [
    { id: "b2", key: "K-2", title: "Second", area: "web", source: "Source 2", status: "done", removedAt: at, type: "fix", addedBy: "work-discoverer", removedReason: "done" },
    { id: "b1", key: "K-1", title: "First", area: "api", source: "Source 1", status: null, removedAt: null, type: null, addedBy: "owner", removedReason: null },
  ];
  const rounds: unknown[] = [];
  const db = { boardItem: { findMany: async (args: unknown) => {
    rounds.push(args); calls.push("accepted");
    return [{ backlogItemId: "b2", acceptedAt: at }, { backlogItemId: "b3", acceptedAt: null }];
  } } };
  const backlogModule = loadModule<typeof Backlog>(backlogPath, {
    "@/server/db": { prisma: db },
    "@/server/pipeline/api.server": { backlogWithStatus: async (id: string, removed: boolean) => {
      assert.equal(id, "trusted"); assert.equal(removed, true); calls.push("items"); return items;
    } },
    "@/server/projects/api": { loadProjectRoster: async () => { calls.push("roster"); return ["z-dev", "a-dev"]; } },
    "@/server/pipeline/api": {
      loadPipelineCatalog: async (client: unknown, id: string): Promise<PipelineCatalog> => {
        assert.equal(client, db); assert.equal(id, "trusted"); calls.push("view");
        return { rules: { fix: "fix-pipeline" }, pipelines: [
          { id: "default", name: "Default", isDefault: true, nodes: graph.nodes, runnable: true },
          { id: "fragment", name: "Fragment", isDefault: false, nodes: ["plan"], runnable: false },
          { id: "fix-pipeline", name: "Fix", isDefault: false, nodes: graph.nodes, runnable: true },
        ] };
      },
    },
    "@/server/projects/api.server": { projectAccess: async () => { calls.push("access"); return { available: false }; } },
  });
  const data = await backlogModule.loadProjectBacklogPage("trusted", { includeRemoved: true, editKey: "K-2" });
  assert.deepEqual(json(data), {
    canWrite: false, rows: json(items.map(({ id, ...item }) => ({ ...item, accepted: id === "b2" }))), editingItem: { key: "K-2", title: "Second", area: "web", source: "Source 2", type: "fix" },
    roster: ["z-dev", "a-dev"], pipelines: [{ id: "default", name: "Default" }, { id: "fix-pipeline", name: "Fix" }],
    preselected: { "K-2": "fix-pipeline", "K-1": "default" },
  });
  assert.deepEqual(calls, ["items", "roster", "view", "accepted", "access"]);
  assert.deepEqual(json(rounds), [{ where: { projectId: "trusted", discardedAt: null }, orderBy: { proposedOn: "desc" }, distinct: ["backlogItemId"],
    select: { backlogItemId: true, acceptedAt: true } }]);
  assert.equal((await backlogModule.loadProjectBacklogPage("trusted", { includeRemoved: true, editKey: "missing" })).editingItem, undefined);
});

it("preselects a pipeline the owner can choose when the routed or default one cannot run", async () => {
  const items = [
    { id: "b1", key: "K-1", title: "Fix", area: "", source: "", status: null, removedAt: null, type: "fix", addedBy: "owner", removedReason: null },
    { id: "b2", key: "K-2", title: "Plain", area: "", source: "", status: null, removedAt: null, type: null, addedBy: "owner", removedReason: null },
  ];
  const load = async (runnable: Record<string, boolean>) => (await loadModule<typeof Backlog>(backlogPath, {
    "@/server/db": { prisma: { boardItem: { findMany: async () => [] } } },
    "@/server/pipeline/api.server": { backlogWithStatus: async () => items },
    "@/server/projects/api": { loadProjectRoster: async () => ["dev"] },
    "@/server/pipeline/api": { loadPipelineCatalog: async (): Promise<PipelineCatalog> => ({ rules: { fix: "fix-pipeline" }, pipelines: [
      { id: "default", name: "Default", isDefault: true, nodes: graph.nodes, runnable: runnable.default },
      { id: "fix-pipeline", name: "Fix", isDefault: false, nodes: graph.nodes, runnable: runnable.fix },
      { id: "other", name: "Other", isDefault: false, nodes: graph.nodes, runnable: runnable.other },
    ] }) },
    "@/server/projects/api.server": { projectAccess: async () => ({ available: true }) },
  }).loadProjectBacklogPage("trusted", { includeRemoved: false, editKey: undefined })).preselected;
  assert.deepEqual(json(await load({ default: true, fix: false, other: true })), { "K-1": "default", "K-2": "default" });
  assert.deepEqual(json(await load({ default: false, fix: true, other: true })), { "K-1": "fix-pipeline", "K-2": "fix-pipeline" });
  assert.deepEqual(json(await load({ default: false, fix: false, other: true })), { "K-1": "other", "K-2": "other" });
  assert.deepEqual(json(await load({ default: false, fix: false, other: false })), { "K-1": "", "K-2": "" });
});

type Route = { default: (input: { params: Promise<{ slug: string; key?: string }>; searchParams?: Promise<Record<string, string>> }) => Promise<unknown> };
type Composition = {
  slug: string; canWrite: boolean; item?: unknown; includeRemoved?: boolean;
  transition?: (...args: unknown[]) => Promise<unknown>;
  discard?: (...args: unknown[]) => Promise<unknown>;
  editing?: { item: { key: string }; update: (...args: unknown[]) => Promise<unknown> };
};

it("detail composition authorizes before loading, preserves the Action binding and owns notFound", async () => {
  const calls: unknown[] = [];
  let missing = false;
  const absent = new Error("not found");
  const item = { key: "K-1" };
  const action = async (...args: unknown[]) => { calls.push(args); };
  const page = loadModule<Route>("src/app/(app)/p/[slug]/items/[key]/page.tsx", {
    "next/navigation": { notFound: () => { throw absent; } },
    "@/server/auth/guard": { requireProjectOwner: async (slug: string) => { calls.push(["guard", slug]); return { projectId: "trusted" }; } },
    "@/fsd/pages/board-item/index.server": { loadBoardItemPage: async (...args: unknown[]) => { calls.push(["load", ...args]); return missing ? null : { item, canWrite: false, pipelineChoices: [] }; } },
    "@/fsd/pages/board-item": { BoardItemPage: () => null },
    "@/fsd/features/change-item-pipeline/index.server": { changeItemPipeline: action },
    "@/fsd/features/review-gate/index.server": { humanTransition: action, retryAcceptance: action, discardItem: action },
  });
  const input = { params: Promise.resolve({ slug: "mine", key: "K-1" }) };
  const element = await page.default(input);
  assert.ok(isValidElement<Composition>(element));
  assert.deepEqual(calls, [["guard", "mine"], ["load", "trusted", "K-1"]]);
  assert.equal(element.props.item, item); assert.equal(element.props.canWrite, false);
  assert.ok(element.props.transition); await element.props.transition("payload");
  assert.deepEqual(calls.at(-1), ["mine", "payload"]);
  assert.ok(element.props.discard); await element.props.discard("K-1", "2026-11-05T00:00:00.000Z");
  assert.deepEqual(calls.at(-1), ["mine", "K-1", "2026-11-05T00:00:00.000Z"]);
  missing = true;
  await assert.rejects(page.default(input), error => error === absent);
});

it("backlog composition parses the URL after its guard and binds updates to the resolved item", async () => {
  const calls: unknown[] = [];
  const action = async (...args: unknown[]) => { calls.push(args); };
  const page = loadModule<Route>("src/app/(app)/p/[slug]/backlog/page.tsx", {
    "@/server/auth/guard": { requireProjectOwner: async () => { calls.push("guard"); return { projectId: "trusted" }; } },
    "@/fsd/shared/routes/project": { readBacklogQuery },
    "@/fsd/pages/project-backlog/index.server": { loadProjectBacklogPage: async (id: string, query: unknown) => {
      calls.push([id, query]); return { rows: [], roster: [], pipelines: [], preselected: {}, canWrite: true, editingItem: { key: "resolved", title: "Edit", type: null, source: "Source", area: "web" } };
    } },
    "@/fsd/pages/project-backlog": { ProjectBacklogPage: () => null },
    "@/fsd/features/edit-backlog/index.server": { addBacklogItem: action, updateBacklogItem: action, removeBacklogItem: action },
    "@/fsd/features/propose-item/index.server": { proposeItem: action },
  });
  const element = await page.default({ params: Promise.resolve({ slug: "mine" }), searchParams: Promise.resolve({ edit: "requested", removed: "1" }) });
  assert.ok(isValidElement<Composition>(element));
  assert.deepEqual(json(calls), ["guard", ["trusted", { editKey: "requested", includeRemoved: true }]]);
  assert.equal(element.props.includeRemoved, true); assert.ok(element.props.editing);
  await element.props.editing.update("previous", "form");
  assert.deepEqual(calls.at(-1), ["mine", "resolved", "previous", "form"]);
});
