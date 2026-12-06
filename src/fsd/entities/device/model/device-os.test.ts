import assert from "node:assert/strict";
import { it } from "node:test";
import { deviceOsLabel } from "./device-os";

it("names each connected OS and marks entries connected before device connect with a dash", () => {
  const cases: [string | null, string][] = [["macos", "macOS"], ["windows", "Windows"], ["linux", "Linux"], ["other", "Other"], ["plan9", "Other"], [null, "—"]];

  for (const [os, label] of cases) assert.equal(deviceOsLabel(os), label, String(os));
});
