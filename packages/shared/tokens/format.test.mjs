import assert from "node:assert/strict";

import { it } from "node:test";

import { TOKEN_KINDS, parseBearer, tokenPrefix } from "./format.mjs";

const body = "a".repeat(43);

it("parseBearer accepts only well-formed user tokens", () => {
  const plain = "hu_" + body;
  assert.equal(parseBearer(`Bearer ${plain}`), plain) ;
  assert.equal(parseBearer(`bearer ${plain}`), plain);
  assert.equal(parseBearer(`Bearer ${plain}`, "user"), plain);
  assert.equal(parseBearer("Bearer nope"), null);
  assert.equal(parseBearer(null), null);
  assert.equal(parseBearer(`Token ${plain}`), null);
});

it("retired project and owner prefixes parse like a malformed token", () => {
  for (const prefix of ["hs_", "ho_"]) assert.equal(parseBearer(`Bearer ${prefix}${body}`), null, prefix);
});

it("user is the only token kind", () => {
  assert.deepEqual(TOKEN_KINDS, { user: "hu_" });
  assert.equal(tokenPrefix("user"), "hu_") ;
  for (const kind of ["agent", "owner", "constructor", "toString"]) {
    assert.throws(() => tokenPrefix(kind), { message: `unknown token kind: ${kind}` });
    assert.throws(() => parseBearer(`Bearer hu_${body}`, kind), { message: `unknown token kind: ${kind}` });
  }
});
