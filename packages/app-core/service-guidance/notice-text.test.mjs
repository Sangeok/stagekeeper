import assert from "node:assert/strict";
import { it } from "node:test";
import { isServiceNoticeText } from "./notice-text.mjs";

it("accepts the limit in trimmed English plain text and rejects addresses and executable syntax", () => {
  for (const length of [72, 280]) {
    assert.equal(isServiceNoticeText("A".repeat(length), length), true);
    assert.equal(isServiceNoticeText("A".repeat(length + 1), length), false);
  }
  assert.equal(isServiceNoticeText("Update - we'll review build 1.2 (phase two).", 72), true);
  for (const value of [" ", "999", " Visit us", "Service\nupdate", "Service\tupdate", "New São Paulo office",
    "Visit example.test", "Visit 127.0.0.1", "Email user@example.test", "Open /docs", "<em>Update</em>", "[Update](https://example.test)"]) {
    assert.equal(isServiceNoticeText(value, 280), false, value);
  }
});
