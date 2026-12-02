import assert from "node:assert/strict";
import { generateKeyPairSync, privateDecrypt } from "node:crypto";
import test from "node:test";
import { mixedItemHold } from "./mixed-item-hold.mjs";

const commit = "a".repeat(40);
const board = { backlogItem: { key: "ITEM-01" }, run: { id: "run", entryId: "entry", node: "verify" }, planCommit: commit, results: [] };
const held = { tool: "resident_review_decide", decision: "blocked", outcome: "held", planCommit: commit, blocker: "verification-unavailable" };
const previous = { runId: "run", slot: "verify", planReview: { afterReview: [held] } };

test("retains the board's exact latest hold reason only for the recipient", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const reason = "PRIVATE\n🚧".padEnd(150, "한");
  const results = ["unrelated history", reason];
  const record = mixedItemHold({ ...board, results }, previous, publicKey);
  assert.equal(record.reasonStatus, "encrypted");
  assert.equal(record.blocker, held.blocker);
  assert.doesNotMatch(JSON.stringify(record), /PRIVATE|unrelated history|한/);
  const plaintext = privateDecrypt({ key: privateKey, oaepHash: "sha256" }, Buffer.from(record.encryptedReason, "base64"));
  assert.equal(plaintext.toString("utf16le"), reason);
  assert.notEqual(mixedItemHold({ ...board, results }, previous, publicKey).encryptedReason, record.encryptedReason);
});

test("keeps absent reasons and unrelated or missing review decisions distinct", () => {
  assert.equal(mixedItemHold(board, previous, null).reasonStatus, "missing");
  for (const stale of [undefined, { ...previous, runId: "other" }, { ...previous, slot: "other" },
    { ...previous, planReview: { afterReview: [{ ...held, planCommit: "b".repeat(40) }] } }]) {
    const record = mixedItemHold({ ...board, results: ["PRIVATE"] }, stale, null);
    assert.deepEqual([record.blocker, record.reasonStatus, record.encryptedReason], [null, "no-recipient", null]);
    assert.doesNotMatch(JSON.stringify(record), /PRIVATE/);
  }
});
