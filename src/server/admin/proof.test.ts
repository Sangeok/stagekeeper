import test from "node:test";
import assert from "node:assert/strict";
import { matchesCode } from "./proof";
test("six digit authenticator values match the RFC 6238 SHA-1 vectors", () => {
  const key = Buffer.from("12345678901234567890").toString("hex");
  assert.equal(matchesCode(key, "287082", 1), true);
  assert.equal(matchesCode(key, "081804", Math.floor(1111111109 / 30)), true);
  assert.equal(matchesCode(key, "287082", 2), false);
  assert.equal(matchesCode(key, "2870827", 1), false);
  assert.equal(matchesCode("bad", "287082", 1), false);
});
