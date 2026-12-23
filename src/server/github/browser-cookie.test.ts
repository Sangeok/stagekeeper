import assert from "node:assert/strict";
import { it } from "node:test";
import { browserCookie } from "./browser-cookie";

it("uses the host-bound cookie only on an https site", () => {
  assert.deepEqual(browserCookie(new URL("https://stagekeeper.test")), { name: "__Host-stagekeeper-github", secure: true });
  assert.deepEqual(browserCookie(new URL("http://localhost:3000")), { name: "stagekeeper-github", secure: false });
});
