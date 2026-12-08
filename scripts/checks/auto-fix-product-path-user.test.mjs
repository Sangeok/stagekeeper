import assert from "node:assert/strict";
import { it } from "node:test";
import { productPathValue } from "./auto-fix-product-path.mjs";

it("reads the product path value as a number", () => {
  assert.equal(typeof productPathValue(), "number");
});
