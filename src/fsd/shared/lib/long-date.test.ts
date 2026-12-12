import assert from "node:assert/strict";
import { it } from "node:test";
import { longDate } from "./long-date";

it("writes a calendar date and a timestamp as the same UTC day", () => {
  assert.equal(longDate("2026-12-11"), "December 11, 2026");
  assert.equal(longDate("2027-01-31T23:59:59.000Z"), "January 31, 2027");
});
