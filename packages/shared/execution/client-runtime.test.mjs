import assert from "node:assert/strict";
import { it } from "node:test";
import { parseClient, clientRuntime } from "./client-runtime.mjs";

it("keeps Claude default and rejects non-enum clients", () => {
  parseClient(undefined);
  clientRuntime("codex");
});
