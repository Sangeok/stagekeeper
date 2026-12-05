import assert from "node:assert/strict";
import { it } from "node:test";

import { parseBearer } from "@harness/shared/tokens/format.mjs";
import { issueRunnerCredential, RUNNER_CREDENTIAL_TTL_MS } from "./runner-credential";
import { hashToken } from "./token-crypto";
import type { UserCredential } from "./user-credential";

const at = new Date("2026-12-05T09:00:00.000Z");
const dayLater = new Date("2026-12-06T09:00:00.000Z");
const root: UserCredential = { userId: "user-1", tokenId: "root", credentialId: "root", delegated: false, sessionApprovals: true };

function tokenStore() {
  const calls: { op: string; args: unknown }[] = [];
  const db = { userToken: {
    deleteMany: async (args: unknown) => { calls.push({ op: "deleteMany", args }); return { count: 1 }; },
    create: async (args: unknown) => { calls.push({ op: "create", args }); return { id: "child" }; },
  } };
  return { db, calls };
}

it("issues a day-long hu_ credential under the caller's root token after deleting that token's expired credentials", async () => {
  const { db, calls } = tokenStore();

  const result = await issueRunnerCredential(db, root, at);

  assert.ok(result.ok);
  const { token, expiresAt } = result.item;
  assert.equal(parseBearer(`Bearer ${token}`), token);
  assert.equal(expiresAt, dayLater.toISOString());
  assert.equal(RUNNER_CREDENTIAL_TTL_MS, 24 * 60 * 60_000);
  assert.deepEqual(calls, [
    { op: "deleteMany", args: { where: { userId: "user-1", parentTokenId: "root", expiresAt: { lte: at } } } },
    { op: "create", args: { data: {
      userId: "user-1", parentTokenId: "root", hash: hashToken(token), label: "background runner",
      sessionApprovals: false, expiresAt: dayLater, usageTrackingStartedAt: at,
    } } },
  ]);
  assert.equal(JSON.stringify(calls).includes(token), false);
});

it("a runner credential cannot issue another credential", async () => {
  const { db, calls } = tokenStore();
  const delegated: UserCredential = { userId: "user-1", tokenId: "root", credentialId: "runner", delegated: true, sessionApprovals: false };

  assert.deepEqual(await issueRunnerCredential(db, delegated, at), { ok: false, reason: "A runner credential cannot issue another credential." });

  assert.deepEqual(calls, []);
});
