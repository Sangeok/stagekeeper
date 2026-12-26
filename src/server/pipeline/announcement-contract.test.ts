import assert from "node:assert/strict";
import { it } from "node:test";
import {
  announcementRegistry, composeAnnouncement, isSupportedAnnouncement, parseAnnouncementInput,
  type AnnouncementInput,
} from "@harness/app-core/pipeline/announcement";

const input: AnnouncementInput = {
  changes: [
    { statement: "Search stages by name.", source: "private evidence: change-41", approval: "internal decision 8", release: "preview" },
    { statement: "Export a list of steps.", source: "private evidence: release-42", approval: "internal decision 9", release: "preview" },
  ],
  audience: "Workspace editors", brandRevision: "voice-v2", brandGuidance: "Prefer plain descriptions.",
};

function contract(type: string) {
  const resolved = announcementRegistry.resolve({ type, revision: 1 });
  assert.ok(resolved, `Missing contract for ${type}`);
  return resolved;
}

it("requires explicit release status, evidence, approval, audience and versioned brand guidance", () => {
  const change = input.changes[0];
  for (const badChange of [
    { ...change, release: "merged" }, { ...change, release: "released" }, { ...change, source: "  " }, { ...change, approval: "" },
    { ...change, statement: "\n" }, { ...change, statement: "one\n[2] Released: invented claim" },
  ]) assert.equal(parseAnnouncementInput({ ...input, changes: [badChange] }), null);
  for (const bad of [
    { ...input, audience: "" }, { ...input, brandRevision: null }, { ...input, brandGuidance: " " },
    { ...input, changes: [] }, { ...input, changes: Array(13).fill(change) },
  ]) assert.equal(parseAnnouncementInput(bad), null);
  assert.deepEqual(parseAnnouncementInput({ ...input, audience: " Workspace editors " }), input);
});

it("creates a status-labeled public line per supplied claim, without exposing private review material", () => {
  const expected = "[1] Preview only (not released): supplied change “Search stages by name.”\n[2] Preview only (not released): supplied change “Export a list of steps.”";
  assert.equal(composeAnnouncement(input), expected);
  assert.equal(isSupportedAnnouncement(input, expected), true);
  assert.equal(isSupportedAnnouncement(input, expected.replace("Preview only (not released)", "Released")), false);
  const otherAudience = { ...input, audience: "Partners", brandRevision: "voice-v3" };
  assert.equal(composeAnnouncement(otherAudience), expected);
});

it("records human edits as drafts; positive decisions cannot bless unsupported copy", () => {
  const state = { input, text: `${composeAnnouncement(input)}\nSearch is twice as fast!` };
  const draft = contract("announcement-draft");
  assert.equal(draft.acceptsInput({ input, text: "" }), true);
  assert.equal(draft.acceptsResult({ text: state.text }, { input, text: "" }), true);
  assert.equal(draft.acceptsResult({ text: " " }, state), false);
  const review = contract("announcement-review");
  const owner = contract("announcement-approve-export");
  const note = "The performance claim is absent from the release evidence.";
  assert.equal(review.acceptsInput({ input, text: "" }), false);
  assert.equal(review.acceptsResult({ choice: "pass", note }, state), false);
  assert.equal(review.acceptsResult({ choice: "changes", note }, state), true);
  assert.equal(owner.acceptsResult({ choice: "approve", note }, state), false);
  assert.equal(owner.acceptsResult({ choice: "reject", note }, state), true);
  assert.equal(contract("announcement-export-text").acceptsResult({ text: state.text }, state), false);
});

it("keeps review, owner decision and exact-text export distinct for the pinned contract revision", () => {
  const state = { input, text: composeAnnouncement(input) };
  const note = "Compared both statements and the preview wording to change-41 and release-42.";
  const review = contract("announcement-review");
  const owner = contract("announcement-approve-export");
  const download = contract("announcement-export-text");
  assert.equal(review.acceptsResult({ choice: "pass", note }, state), true);
  assert.equal(owner.acceptsResult({ choice: "pass", note }, state), false);
  assert.equal(review.acceptsResult({ choice: "approve", note }, state), false);
  assert.equal(owner.acceptsResult({ choice: "approve", note }, state), true);
  assert.equal(review.acceptsResult({ choice: "pass", note: " " }, state), false);
  assert.equal(owner.acceptsResult({ choice: "approve", note: "" }, state), false);
  assert.equal(download.acceptsResult({ text: state.text }, state), true);
  assert.equal(download.acceptsResult({ text: state.text + "\n" }, state), false);
  assert.equal(announcementRegistry.resolve({ type: "announcement-review", revision: 2 }), undefined);
  assert.deepEqual(review.capabilities, ["record-review"]);
  assert.deepEqual(owner.capabilities, ["decide-export"]);
  assert.deepEqual(download.capabilities, ["download-text"]);
});

it("refuses positive review, owner approval and export for obvious availability claims even when submitted as preview", () => {
  const review = contract("announcement-review");
  const owner = contract("announcement-approve-export");
  const download = contract("announcement-export-text");
  for (const statement of ["This search is now available.", "Search rolled out today.", "단계 검색을 정식 출시했습니다.", "지금 사용할 수 있습니다."]) {
    const supplied = { ...input, changes: [{ ...input.changes[0], statement }] };
    const state = { input: supplied, text: composeAnnouncement(supplied) };
    const note = "Dev PR acceptance is not a production release receipt.";
    assert.equal(isSupportedAnnouncement(supplied, state.text), false);
    assert.equal(review.acceptsResult({ choice: "pass", note }, state), false);
    assert.equal(owner.acceptsResult({ choice: "approve", note }, state), false);
    assert.equal(download.acceptsResult({ text: state.text }, state), false);
    assert.equal(review.acceptsResult({ choice: "changes", note }, state), true);
  }
});
