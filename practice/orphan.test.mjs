import assert from "node:assert/strict";
import { it } from "node:test";

it("runs nowhere", () => assert.ok(Date.now() > 0));
