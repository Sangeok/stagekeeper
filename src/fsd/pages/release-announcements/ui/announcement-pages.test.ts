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
