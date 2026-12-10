import assert from "node:assert/strict";
import { it } from "node:test";

import { SITE_PATHS, sitePath } from "./site";

it("names exactly the three public pricing and legal routes", () => {
  assert.deepEqual(SITE_PATHS, { pricing: "/pricing", privacy: "/privacy", terms: "/terms" });
  for (const id of Object.keys(SITE_PATHS) as Array<keyof typeof SITE_PATHS>) assert.equal(sitePath(id), SITE_PATHS[id]);
});
