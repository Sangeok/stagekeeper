import assert from "node:assert/strict";

import { it } from "node:test";

import { hashToken, newToken } from "./token-crypto";
import { parseBearer } from "@harness/shared/tokens/format.mjs";

it("new tokens are user tokens, unique, and hash deterministically", () => {
    const a = newToken(), b = newToken();
    assert.match(a.plain, /^hu_[A-Za-z0-9_-]{43}$/);
    assert.equal(parseBearer(`Bearer ${a.plain}`), a.plain);
    assert.notEqual(a.plain, b.plain);
    assert.equal(a.hash, hashToken(a.plain));
    assert.equal(a.hash.length, 64);
  });
