import assert from "node:assert/strict";
import { it } from "node:test";
import { afterAnswer, afterLookup, codeCharacters, CONNECT_START, type ConnectStep } from "./connect-request";

const request = { name: "desk", os: "linux", requestedAt: "2026-12-06T09:30:00.000Z" };
const review: Extract<ConnectStep, { step: "review" }> = { step: "review", code: "KXRT-4821", request, error: null };

it("starts at the code entry and moves to the request details once the code matches", () => {
  assert.deepEqual(CONNECT_START, { step: "code", error: null });
  assert.deepEqual(afterLookup("KXRT-4821", { ok: true, request }), review);
});

it("keeps the code entry with the reason when the code does not lead to a waiting request", () => {
  for (const reason of ["no-match", "expired", "rate-limited"] as const) {
    assert.deepEqual(afterLookup("KXRT-4821", { ok: false, reason, message: `message ${reason}` }), { step: "code", error: `message ${reason}` });
  }
});

it("finishes with the chosen answer", () => {
  for (const decision of ["allow", "deny"] as const) assert.deepEqual(afterAnswer(review, { ok: true, decision }), { step: "done", decision });
});

it("returns to the code entry when the request ended, but keeps the details to retry after the request limit", () => {
  assert.deepEqual(afterAnswer(review, { ok: false, reason: "no-match", message: "gone" }), { step: "code", error: "gone" });
  assert.deepEqual(afterAnswer(review, { ok: false, reason: "expired", message: "late" }), { step: "code", error: "late" });
  assert.deepEqual(afterAnswer(review, { ok: false, reason: "rate-limited", message: "wait" }), { ...review, error: "wait" });
});

it("keeps the letters and digits of a typed or pasted code, uppercased, up to eight", () => {
  assert.equal(codeCharacters(" kxrt-4821 \n"), "KXRT4821");
  assert.equal(codeCharacters("KXRT-4821-EXTRA"), "KXRT4821");
  assert.equal(codeCharacters("kx"), "KX");
  assert.equal(codeCharacters("-- !"), "");
});
