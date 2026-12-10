import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import type { BacklogRow } from "./backlog-table";
import { ProjectBacklogPage } from "./project-backlog-page";

const untouched = async () => assert.fail("rendering must not write");
const row = (key: string, status: string | null): BacklogRow => ({ key, title: "title", type: null, addedBy: "owner", removedReason: null, area: "", source: "", status, removedAt: null });
const render = (rows: BacklogRow[]) => renderToStaticMarkup(withAppRouterTestContext(createElement(ProjectBacklogPage, {
  canWrite: true, slug: "sample", rows, includeRemoved: false, add: untouched, remove: untouched, propose: untouched, roster: ["dev"], pipelines: [], preselected: {},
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

it("shows no confirmation until Remove is pressed", () => {
  assert.doesNotMatch(render([row("K-1", null)]), /Remove item|from the backlog\?/);
});
