import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BacklogTable } from "./backlog-table.tsx";

const rowTexts = (html) => {
  const list = html.match(/<ol aria-label="Backlog items"[^>]*>([\s\S]*)<\/ol>/)?.[1];
  assert.ok(list, "the backlog is one ordered list");
  return [...list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((match) => match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
};

it("preserves Source text, including removed rows, without any mutation controls", () => {
  const html = renderToStaticMarkup(createElement(BacklogTable, { slug: "test", canWrite: false, renderRowActions: () => { throw Error("must not run"); }, rows: [
    { type: null, addedBy: "owner", removedReason: null, key: "X-1", title: "Read me", area: "src", source: "Observation\nFull diagnosis", removedAt: new Date(), status: null },
  ] }));
  assert.match(html, /<details>/); assert.match(html, /Source/); assert.match(html, /Observation\nFull diagnosis/);
  assert.match(html, />Removed<\/span>/);
  assert.doesNotMatch(html, /<form|<button|\?edit=/);
});

it("shows type, author, area and each removal reason", () => {
  const rows = ["done", "owner", "discarded", null].map((removedReason, i) => ({
    key: `ITEM-0${i + 1}`, title: "title", type: i ? null : "fix", addedBy: i ? "owner" : "feature-scout",
    area: i ? "" : "src/web", source: "", removedAt: new Date(), removedReason, status: null,
  }));
  const html = renderToStaticMarkup(createElement(BacklogTable, { slug: "test", canWrite: false, rows }));
  assert.deepEqual(rowTexts(html), [
    "ITEM-01 title fix Source Added by feature-scout · src/web · Not on board Implemented",
    "ITEM-02 title Source Added by You · Not on board Removed",
    "ITEM-03 title Source Added by You · Not on board Discarded",
    "ITEM-04 title Source Added by You · Not on board Removed",
  ]);
  assert.equal([...html.matchAll(/>Removed<\/span>/g)].length, 2);
});

it("lists each item as one row: key, title and type first, then author, area and board status, with actions last", () => {
  const rows = [
    { key: "ITEM-01", title: "Group rows by area", type: "feat", addedBy: "owner", area: "src/web", source: "", removedAt: null, removedReason: null, status: null },
    { key: "ITEM-02", title: "Fix the stale chip", type: null, addedBy: "feature-scout", area: "", source: "", removedAt: null, removedReason: null, status: "planning" },
  ];
  const html = renderToStaticMarkup(createElement(BacklogTable, { slug: "test", canWrite: true, rows,
    renderRowActions: (row) => createElement("button", { type: "button" }, `Act ${row.key}`) }));

  assert.doesNotMatch(html, /<table/);
  assert.deepEqual(rowTexts(html), [
    "ITEM-01 Group rows by area feat Added by You · src/web · Not on board Act ITEM-01",
    "ITEM-02 Fix the stale chip Added by feature-scout · On board: Planning Act ITEM-02",
  ]);
  for (const key of ["ITEM-01", "ITEM-02"]) assert.match(html, new RegExp(`<span class="[^"]*\\bwhitespace-nowrap\\b[^"]*">${key}</span>`));
});

it("names the agent that added an item and says You only for the owner", () => {
  const rows = ["owner", "work-discoverer", "feature-scout"].map((addedBy, i) => ({
    key: `ITEM-0${i + 1}`, title: "title", type: null, addedBy, area: "", source: "", removedAt: null, removedReason: null, status: null,
  }));
  const html = renderToStaticMarkup(createElement(BacklogTable, { slug: "test", canWrite: true, rows }));
  assert.deepEqual(rowTexts(html), [
    "ITEM-01 title Added by You · Not on board",
    "ITEM-02 title Added by work-discoverer · Not on board",
    "ITEM-03 title Added by feature-scout · Not on board",
  ]);
});

it("says the backlog is empty inside the same frame", () => {
  for (const [canWrite, sentence] of [[true, "No backlog items yet. Run the pipeline in your coding client and work-discoverer adds the ones it has evidence for, or add one below."], [false, "No backlog items yet."]]) {
    const html = renderToStaticMarkup(createElement(BacklogTable, { slug: "test", canWrite, rows: [] }));
    assert.ok(html.includes(sentence));
    assert.doesNotMatch(html, /<table|<li/);
  }
});

it("names a done board item Implemented until its acceptance record and Accepted after it, in its state and its removal mark", () => {
  const rows = [false, true].map((accepted, i) => ({
    key: `ITEM-0${i + 1}`, title: "title", type: null, addedBy: "owner", area: "", source: "", removedAt: new Date(), removedReason: "done", status: "done", accepted,
  }));
  const html = renderToStaticMarkup(createElement(BacklogTable, { slug: "test", canWrite: false, rows }));
  assert.deepEqual(rowTexts(html), [
    "ITEM-01 title Source Added by You · On board: Implemented Implemented",
    "ITEM-02 title Source Added by You · On board: Accepted Accepted",
  ]);
});
