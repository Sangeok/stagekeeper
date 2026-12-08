import assert from "node:assert/strict";
import { it } from "node:test";
import { productPathValue } from "./auto-fix-product-path.mjs";

it("returns the value the prepared product change sets", () => {
  assert.equal(productPathValue(), 2);
});
