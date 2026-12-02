import assert from "node:assert/strict";
import { it } from "node:test";

it("fails on purpose so CI shows the database step still runs", () => {
  assert.fail("intentional failure for the server job probe");
});
