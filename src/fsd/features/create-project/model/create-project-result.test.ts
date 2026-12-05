import assert from "node:assert/strict";
import { it } from "node:test";
import { toCreateProjectState } from "./create-project-result";

it("uses the service's actual slug and never carries a token", () => {
  assert.deepEqual(toCreateProjectState({ status: "created", slug: "actual" }), { status: "created", slug: "actual" });
  for (const status of ["existing", "disconnected"] as const) {
    assert.deepEqual(toCreateProjectState({ status, slug: "actual", reason: "disconnected" }), { status, slug: "actual" });
  }
  for (const status of ["capped", "integrity"] as const) assert.deepEqual(toCreateProjectState({ status, reason: "failure" }), { status: "error", error: "failure" });
});
