import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import { DOC_LINK_NOTE } from "@/fsd/entities/board-item";
import { turnItemOf } from "@/fsd/widgets/turn-banner";
import { buttonClass } from "@/fsd/shared/ui/button";
import { toItemDocs } from "../model/item-docs";
import { BoardItemPage, type BoardItemView } from "./board-item-page";

const at = new Date("2026-09-30T01:49:00.000Z");
const repo = { owner: "owner", repo: "repo", branch: "main" };
const reports = [{ id: "r1", at, actor: "main-loop", path: "docs/acceptance.md", commit: "abcdef123", isAcceptance: true, acceptedAt: at }];
const graph = { nodes: ["discover-work", "assign-work", "plan", "verify", "implement", "accept"], gates: ["before-plan", "before-implement"] };
const later = new Date(at.getTime() + 3 * 86_400_000).toISOString();
const turn = (status: string, cursorNode: string | null, failed = false, acceptedAt: Date | null = null) =>
  turnItemOf({ key: "K-1", status, agent: "dev", acceptedAt, updatedAt: at }, { cursorNode, turnDispatched: false, activeAt: null, handoff: null }, failed, Date.parse(later));
const waiting = { status: "done", acceptedAt: null, pipeline: { pipelineId: "default", name: "Default", canChange: false, runState: "running" as const, version: 11, graph, cursor: "accept" }, turn: turn("done", "accept") };
const item: BoardItemView = {
  id: "board", pipeline: { pipelineId: "default", name: "Default", canChange: false, runState: "completed", version: 11, graph, cursor: "accept" },
  turn: turn("done", null, false, at), origin: "assign-work", client: "claude", now: later,
  key: "K-1", title: "Keep every round", area: "web", agent: "dev", status: "done", reason: "Traceable decisions",
  results: ["Implemented"], validation: null, proposedOn: at, acceptedAt: at, acceptanceFailure: null, updatedAt: at.toISOString(), repo, reports,
  events: [{ id: "e1", at: new Date(at.getTime() - 1), actor: "pipeline", channel: null, from: "implementing", to: "done", note: null },
    { id: "e2", at, actor: "agent", channel: null, from: "done", to: "done", note: "report" }],
  docs: toItemDocs({ planPath: "docs/plan.md", planCommit: "plan123", acceptedAt: at, reports }, repo), historyTruncated: true,
};

const render = (patch: Partial<BoardItemView> = {}, canWrite = true) => renderToStaticMarkup(withAppRouterTestContext(createElement(BoardItemPage, { slug: "example", pipelineChoices: [], changePipeline: async () => ({ success: true as const, data: null }), retryAcceptance: async () => ({ success: true as const, data: undefined }), item: { ...item, ...patch }, canWrite, transition: async () => ({ success: true as const, data: undefined }), discard: async () => ({ success: true as const, data: undefined }) })));

it("offers hold, send back and discard for work the pipeline holds in review or proposal, but not read-only or past review", () => {
  const label = ">Hold, send back or discard<";
  const stuckAtVerify = render({ status: "in_review", acceptedAt: null, validation: null });
  assert.ok(stuckAtVerify.includes(label));
  assert.ok(stuckAtVerify.includes("More actions"));
  assert.ok(render({ status: "proposed", acceptedAt: null }).includes(label));
  for (const status of ["planning", "implementing", "done", "on_hold"]) assert.ok(!render({ status, acceptedAt: null }).includes(label), status);
  assert.ok(!render({ status: "in_review", acceptedAt: null }, false).includes(label));
});

it("shows saved assignment policy, evidence, alternatives and assignee rationale", () => {
  const html = render({ selectionDecision: { contextKey: "snapshot", policy: "Oldest first", criterion: "First eligible issue", readiness: "Dependencies checked", assignmentReason: "Owns web", uncertainties: [], evidence: [{ key: "K-1", quote: "Submit fails <script>" }], comparisons: [{ key: "K-2", reason: "Newer issue" }] } });
  for (const text of ["Assignment decision", "Oldest first", "First eligible issue", "Dependencies checked", "Owns web", "K-2", "Newer issue", "Submit fails &lt;script&gt;"]) assert.ok(html.includes(text), text);
  assert.ok(!render().includes("Assignment decision"));
});

it("Documents, History and the direct Failure record anchor all retain reserved path data", () => {
  const path = "docs/#?% 한글.md";
  const encodedReports = reports.map(report => ({ ...report, path, commit: "commit" }));
  const html = render({ reports: encodedReports, docs: toItemDocs({ planPath: path, planCommit: "commit", acceptedAt: at, reports: encodedReports }, repo), acceptanceFailure: { id: "failure", checks: [3], note: "failed", path, commit: "commit", at } });
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1].replaceAll("&amp;", "&")).filter(href => href.startsWith("https://github.com/"));
  assert.equal(hrefs.length, 4);
  for (const href of hrefs) {
    const url = new URL(href);
    assert.equal(url.hash, ""); assert.equal(url.search, "");
    assert.equal(decodeURIComponent(url.pathname), `/owner/repo/blob/commit/${path}`);
  }
  assert.ok(html.includes("Failure record"));
  assert.ok(html.includes(DOC_LINK_NOTE));
});

it("preserves Documents, reopen and UTC header while replacing only History", () => {
  const html = render();
  assert.match(html, /Proposed 2026-09-30 01:49/);
  assert.match(html, /Accepted 2026-09-30 01:49/);
  assert.match(html, /Not verified/);
  assert.match(html, /href="https:\/\/github.com\/owner\/repo\/blob\/plan123\/docs\/plan.md"/);
  assert.match(html, /Reopen implementation/);
  assert.match(html, /Reopen planning instead/);
  const documents = html.indexOf(">Documents<");
  const reopen = html.indexOf(">Reopen<");
  const history = html.indexOf(">History<");
  assert.ok(documents > 0 && reopen > documents && history > reopen);
  assert.equal(html.split(DOC_LINK_NOTE).length - 1, 1);
  const timeline = html.slice(history);
  assert.ok(timeline.indexOf("implementing → done") < timeline.indexOf("Acceptance record"));
  assert.match(timeline, /pipeline · auto/);
  assert.ok(!timeline.includes("done → done"));
  assert.ok(!timeline.includes("/items/K-1"));
  assert.match(timeline, /History older than 30 days opens on Pro\./);
});

it("preserves read-only and non-done reopen restrictions and optional sections", () => {
  assert.ok(!render({}, false).includes("Reopen implementation"));
  const html = render({ status: "planning", acceptedAt: null, docs: [], reports: [], historyTruncated: false });
  assert.ok(!html.includes(">Documents<"));
  assert.ok(!html.includes("Reopen implementation"));
  assert.ok(!html.includes("Accepted 2026"));
  assert.ok(!html.includes(DOC_LINK_NOTE));
  assert.ok(!html.includes("History older than 30 days"));
});

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
const order = (html: string, marks: string[]) => marks.map(mark => { const at = html.indexOf(mark); assert.ok(at >= 0, mark); return at; });

it("opens with the status line and this item's span of its pinned pipeline, without a state chip", () => {
  const html = render(waiting);
  const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  assert.ok(text(header).includes("Implemented · Waiting for acceptance"));
  assert.ok(!header.includes("rounded-full"));
  const rail = html.slice(html.indexOf('aria-label="Progress"'), html.indexOf("</section>", html.indexOf('aria-label="Progress"')));
  assert.ok(text(rail).includes("Default · version 11 · Run in progress · Added by Assign work"));
  const steps = [...rail.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map(match => text(match[1]));
  assert.deepEqual(steps, ["✓Request planyou", "✓Plan", "✓Verify", "✓Approve implementationyou", "✓Implement", "6Accept"]);
  assert.ok(!html.includes("The pipeline finished"));
  assert.ok(!html.includes("The implementation span is complete"));
  const [, , next, evidence, documents, other, history] = order(html, ["<header", 'aria-label="Progress"', "Next, in Claude Code", ">Evidence<", ">Documents<", ">Other actions<", ">History<"]);
  assert.ok(next < evidence && evidence < documents && documents < other && other < history);
  assert.ok(html.includes("Continue the pipeline for K-1: accept — check the result against the plan."));
});

it("puts a failed acceptance where the next command would be", () => {
  const failure = { id: "f", checks: [3], note: "could not run", path: "docs/fail.md", commit: "fail123", at };
  const html = render({ ...waiting, acceptanceFailure: failure, turn: turn("done", "accept", true) });
  assert.match(html, /Implemented<\/span> · <span class="text-risk">Failed acceptance<\/span>/);
  const [failed, evidence] = order(html, [">Acceptance failed<", ">Evidence<"]);
  assert.ok(failed < evidence);
  assert.ok(!html.includes("Next, in Claude Code"));
  assert.match(html, /3 Verify command · 2026-09-30 01:49/);
  assert.match(html, /href="https:\/\/github.com\/owner\/repo\/blob\/fail123\/docs\/fail.md"/);
  assert.ok(!render({ acceptanceFailure: failure }, false).includes("Run acceptance again"));
});

it("gathers reopening, holding and other pipelines under Other actions with a quiet reopen", () => {
  const html = render();
  const other = html.slice(html.indexOf(">Other actions<"), html.indexOf(">History<"));
  assert.ok(other.includes(`<button type="button" class="${buttonClass("quiet")}">Reopen implementation</button>`));
  assert.match(other, /href="\/p\/example\/pipeline\?work=K-1"[^>]*>Run another pipeline on K-1</);
  const readOnly = render(waiting, false);
  for (const absent of [">Other actions<", "Run another pipeline", "Next, in Claude Code"]) assert.ok(!readOnly.includes(absent), absent);
});

it("names how the item came in, reports acceptance by age and stops a closed run at its step", () => {
  assert.ok(text(render()).includes("Accepted · 3 days ago"));
  assert.ok(!text(render()).includes("Accepted · Accepted"));
  assert.ok(text(render({ ...waiting, origin: "owner" })).includes("Run in progress · Put on the board by you"));
  assert.ok(!text(render({ ...waiting, origin: null })).includes("Added by"));
  const closed = render({ ...waiting, status: "implementing", pipeline: { ...waiting.pipeline, runState: "closed", cursor: "implement" }, turn: turn("implementing", null) });
  assert.ok(text(closed).includes("Default · version 11 · Run closed"));
  assert.ok(!closed.includes('aria-current="step"'));
  const gate = render({ ...waiting, status: "proposed", pipeline: { ...waiting.pipeline, cursor: "before-plan" }, turn: turn("proposed", "before-plan") });
  assert.ok(text(gate).includes("Proposed · Needs a plan request"));
  assert.match(gate, /<li[^>]*aria-current="step"[^>]*>.*?Request plan/);
  assert.ok(!gate.includes("Next, in Claude Code"));
  const legacy = render({ ...waiting, pipeline: { pipelineId: null, name: "Default", canChange: false, runState: null, version: null, graph: null, cursor: null }, turn: turn("done", null) });
  assert.ok(text(legacy).includes("Default"));
  assert.ok(!legacy.includes('aria-label="Progress steps"'));
});
