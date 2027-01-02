import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnnouncementDetailPage, AnnouncementListPage } from "./announcement-pages";
import type { AnnouncementView } from "../model/announcement-view";

const action = async () => null;
const input: AnnouncementView["input"] = {
  changes: [{ statement: "Search by stage name", source: "Change 142", approval: "Owner recorded acceptance", release: "preview" }],
  audience: "Editors", brandRevision: "Brand 2", brandGuidance: "Use brief factual sentences.",
};
const run: AnnouncementView = { id: "fixture-run", version: 3, artifactVersion: 1, draftedBy: "local-composer", grounded: true, phase: "review", text: "Preview: Search by stage name.", input, review: null, decision: null };
const detail = (record: AnnouncementView) => renderToStaticMarkup(createElement(AnnouncementDetailPage, { run: record, review: action, revise: action, decide: action }));

it("separates human review from owner download approval and shows the sources of the revision", () => {
  const html = detail(run);
  assert.match(html, /Mark review passed/);
  assert.match(html, /Request changes/);
  assert.match(html, /Source: Change 142/);
  assert.match(html, /Release status: Preview/);
  assert.match(html, /Draft revision 1/);
  assert.match(html, /Run version 3/);
  assert.doesNotMatch(html, /Approve this revision for download|href="[^"]*\/download\?/);
  const reviewed = detail({ ...run, phase: "approval", review: { choice: "pass", note: "Checked change 142 and Brand 2" } });
  assert.match(reviewed, /Checked change 142 and Brand 2/);
  assert.match(reviewed, /Approve this revision for download/);
  assert.doesNotMatch(reviewed, /href="[^"]*\/download\?/);
});

it("links only the approved current version, not an announcement returned for changes", () => {
  const html = detail({ ...run, phase: "approved", decision: { choice: "approve", note: "Use this text for a local download." } });
  assert.match(html, /href="\/workflows\/announcements\/fixture-run\/download\?version=3"/);
  const returned = detail({ ...run, phase: "changes", review: { choice: "changes", note: "Remove the release date." } });
  assert.match(returned, /Remove the release date/);
  assert.doesNotMatch(returned, /href="[^"]*\/download\?|Approve this revision for download/);
});

it("offers draft creation without a repository and links directly to the account's saved work", () => {
  const html = renderToStaticMarkup(createElement(AnnouncementListPage, {
    create: action, runs: [{ id: "run-a", version: 4, phase: "review", title: "Search by stage name" }],
  }));
  assert.match(html, /href="\/projects"[^>]*>Back to projects</);
  assert.match(html, /No repository is required/);
  assert.match(html, /saves the inputs, draft revisions, and review notes to your account/);
  assert.match(html, /href="\/workflows\/announcements\/run-a"[^>]*>Search by stage name/);
  assert.match(html, /Create draft/);
  assert.match(html, /Preview only/);
  assert.doesNotMatch(html, /value="released"|>Released<\/option>/);
});

it("keeps a manually changed draft visible but offers no enabled approval path while the source disagrees", () => {
  const html = detail({ ...run, grounded: false, draftedBy: "owner", text: "Invented release date" });
  assert.match(html, /Saved by you/);
  assert.match(html, /correct the approved change and rebuild/);
  assert.match(html, /<button[^>]*disabled[^>]*>Mark review passed/);
  assert.doesNotMatch(html, /Approve this revision for download|href="[^"]*\/download\?/);
});

function section(html: string, name: string) {
  const match = Array.from(html.matchAll(/<section\b[^>]*aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/section>/gu))
    .find(parts => parts[1] === name);
  assert.ok(match, 'Expected section: ' + name);
  return { markup: match[2], index: match.index };
}

it("keeps each saved title, link, status and version together above the creation form", () => {
  const html = renderToStaticMarkup(createElement(AnnouncementListPage, { create: action, runs: [
    { id: "stage-search", title: "Find a stage by name.", phase: "review", version: 1 },
    { id: "shortcuts", title: "New keyboard shortcuts.", phase: "approved", version: 6 },
  ] }));
  const saved = section(html, "Saved announcements");
  assert.ok(saved.index < section(html, "Create a draft").index);
  const rows = Array.from(saved.markup.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gu), match => match[1]);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /href="\/workflows\/announcements\/stage-search"[^>]*>Find a stage by name\.<\/a>/u);
  assert.match(rows[0], /Needs review \u00b7 Version 1</u);
  assert.doesNotMatch(rows[0], /Approved for download/u);
  assert.match(rows[1], /href="\/workflows\/announcements\/shortcuts"[^>]*>New keyboard shortcuts\.<\/a>/u);
  assert.match(rows[1], /Approved for download \u00b7 Version 6</u);
});

it("shows the first preview draft apart from private sources and offers review, not download", () => {
  const text = "[1] Preview only (not released): supplied change \u201cSearch by stage name\u201d";
  const html = detail({ ...run, version: 1, text });
  assert.match(html, /Needs review \u00b7 Run version 1</u);
  const draft = section(html, "Draft").markup;
  assert.match(draft, /Draft revision 1 \u00b7 Assembled from your inputs/u);
  assert.ok(draft.includes(text));
  assert.doesNotMatch(draft, /Change 142|Owner recorded acceptance/u);
  const review = section(html, "Review and approval").markup;
  assert.match(review, /<button\b(?![^>]*\sdisabled="")[^>]*>Mark review passed<\/button>/u);
  assert.match(review, /<button\b(?![^>]*\sdisabled="")[^>]*>Request changes<\/button>/u);
  assert.doesNotMatch(review, /Record owner decision|Download approved text/u);
});

it("keeps scoped results read-only and offers a scoped download only when its exact receipt is valid", () => {
  const render = (record: AnnouncementView, exportApproved: boolean) => renderToStaticMarkup(
    createElement(AnnouncementDetailPage, { run: record, projectId: "space-2", exportApproved }));
  for (const phase of ["review", "approval", "changes", "approved"] as const) {
    const html = render({ ...run, phase }, false);
    assert.match(html, /href="\/projects\/space-2"/);
    assert.doesNotMatch(html, /<form|Revise inputs or draft|Approve this revision for download|download\?version=/);
  }
  const html = render({ ...run, phase: "approved" }, true);
  assert.match(html, /Saved to this project/);
  assert.match(html, /href="\/projects\/space-2\/announcements\/fixture-run\/download\?version=3"/);
  assert.doesNotMatch(html, /\/workflows\/announcements|<form/);
});
