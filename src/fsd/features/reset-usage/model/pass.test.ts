import assert from "node:assert/strict";
import { it } from "node:test";
import { expiryText, timeLeft } from "./pass";

it("distinguishes exact UTC expiries while keeping indefinite passes together", () => {
  assert.equal(expiryText(null), "No expiry");
  assert.equal(expiryText("2027-01-01T14:00:00.000Z"), "Expires 2027-01-01 14:00 UTC");
  assert.equal(expiryText("2027-01-01T14:00:01.000Z"), "Expires 2027-01-01 14:00:01 UTC");
  assert.equal(expiryText("2027-01-01T14:00:01.001Z"), "Expires 2027-01-01 14:00:01.001 UTC");
});

it("shows the remaining automatic reset time down to the final minute", () => {
  const end = "2026-12-12T14:00:00.000Z";
  const at = Date.parse(end);
  assert.equal(timeLeft(end, at - 18_000_000), "5 h");
  assert.equal(timeLeft(end, at - 5_520_000), "1 h 32 min");
  assert.equal(timeLeft(end, at - 120_000), "2 min");
  assert.equal(timeLeft(end, at - 1), "less than a minute");
  assert.equal(timeLeft(end, at), "0 min");
});
