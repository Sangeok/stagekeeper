import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import type { BacklogRow } from "./backlog-table";
import { ProjectBacklogPage } from "./project-backlog-page";

const untouched = async () => assert.fail("rendering must not write");
const row = (key: string, status: string | null): BacklogRow => ({ key, title: "title", type: null, addedBy: "owner", removedReason: null, accepted: false, area: "", source: "", status, removedAt: null });
const render = (rows: BacklogRow[], editing?: string, includeRemoved = false) => renderToStaticMarkup(withAppRouterTestContext(createElement(ProjectBacklogPage, {
  canWrite: true, slug: "sample", rows, includeRemoved, add: untouched, remove: untouched, propose: untouched, roster: ["dev"], pipelines: [], preselected: {},
  editing: editing === undefined ? undefined : { item: { key: editing, title: "title", area: "", source: "", type: null }, update: untouched },
})));
const rows = (html: string) => [...html.matchAll(/<li\b[\s\S]*?<\/li>/g)].map(([item]) => item);

it("offers Remove only where the server accepts it: off the board, on hold or done", () => {
  const [offBoard, onHold, done, implementing, inReview] = rows(render([
    row("K-1", null), row("K-2", "on_hold"), row("K-3", "done"), row("K-4", "implementing"), row("K-5", "in_review"),
  ]));

  for (const [item, key] of [[offBoard, "K-1"], [onHold, "K-2"], [done, "K-3"]]) {
    assert.match(item!, new RegExp(`<button[^>]*aria-label="Remove ${key}"[^>]*aria-expanded="false"[^>]*>Remove</button>`));
  }
  for (const item of [implementing, inReview]) assert.doesNotMatch(item!, />Remove</);
});

it("opens the edit form inside its own row, in place of that row's actions", () => {
  const html = render([row("K-1", null), row("K-2", "implementing")], "K-2", true);
  const [first, second] = rows(html);

  assert.match(first!, /<a[^>]*aria-label="Edit K-1"[^>]*href="\/p\/sample\/backlog\?edit=K-1&amp;removed=1"[^>]*>Edit<\/a>/);
  assert.doesNotMatch(first!, /<form/);
  assert.match(second!, /<form[^>]*aria-label="Edit K-2"/);
  assert.match(second!, /<a[^>]*href="\/p\/sample\/backlog\?removed=1"[^>]*>Cancel<\/a>/);
  assert.doesNotMatch(second!, />Edit<|>Remove<|Put on the board/);
  assert.doesNotMatch(html, /<a[^>]*>title<\/a>/);
});

it("adds with a title alone and keeps the other fields behind one link", () => {
  for (const html of [render([row("K-1", null)]), render([row("K-1", null)], "K-1")]) {
    const form = html.slice(html.lastIndexOf("<form"));
    assert.match(form, /Add backlog item/);
    assert.match(form, /<input[^>]*name="title"/);
    assert.match(form, />Add<\/button>/);
    assert.match(form, /<button type="button"[^>]*>Add type, area or source<\/button>/);
    assert.doesNotMatch(form, /name="area"|name="source"|<select/);
  }
});

it("shows no confirmation until Remove is pressed", () => {
  assert.doesNotMatch(render([row("K-1", null)]), /Remove item|from the backlog\?/);
});
