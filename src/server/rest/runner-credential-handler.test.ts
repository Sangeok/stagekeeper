import assert from "node:assert/strict";
import { it } from "node:test";

import { issueRunnerCredential, newToken } from "@/server/tokens/api";
import type { UserTokenRecord } from "@/server/tokens/contracts";
import { restFailureResponse } from "./response";
import { makeRunnerCredentialRequest, type RunnerCredentialDeps } from "./runner-credential-handler";

const user = newToken();
const header = `Bearer ${user.plain}`;
const rootRow: UserTokenRecord = { id: "root", userId: "user-1", revokedAt: null, expiresAt: null, sessionApprovals: true, parentTokenId: null, parent: null };
const runnerRow: UserTokenRecord = {
  ...rootRow, id: "runner", sessionApprovals: false, parentTokenId: "root",
  parent: { revokedAt: null, expiresAt: null }, expiresAt: new Date(Date.now() + 3_600_000),
};

function setup(row: UserTokenRecord | null, limited = false) {
  const order: string[] = [];
  const writes: string[] = [];
  const tx = { $queryRaw: async (sql: TemplateStringsArray) => sql.join("").includes("clock_timestamp") ? [{ now: new Date() }] : [], userToken: {
    findFirst: async () => row,
    deleteMany: async () => { writes.push("deleteMany"); return { count: 0 }; },
    create: async () => { writes.push("create"); return { id: "child" }; },
  } };
  const db = { $transaction: (work: (db: typeof tx) => unknown) => work(tx) } as unknown as Parameters<typeof issueRunnerCredential>[0];
  const deps: RunnerCredentialDeps = {
    findUserTokenByHash: async (hash) => { order.push("token"); return hash === user.hash ? row : null; },
    recordTokenUsage: async (tokenId) => { order.push(`usage:${tokenId}`); },
    requestLimit: async (userId) => {
      order.push(`limit:${userId}`);
      return limited ? { ok: false, reason: "Too many requests.", code: "RATE_LIMITED", retryAfterSec: 30 } : null;
    },
    issueRunnerCredential: (credential, at) => { order.push(`issue:${credential.credentialId}`); return issueRunnerCredential(db, credential, at); },
  };
  return { request: makeRunnerCredentialRequest(deps), order, writes };
}

it("issues a runner credential for an active root token after the account request limit", async () => {
  const { request, order, writes } = setup(rootRow);

  const result = await request(header);

  assert.ok(result.ok);
  assert.match(result.token, /^hu_/);
  assert.notEqual(result.token, user.plain);
  assert.ok(Date.parse(result.expiresAt) > Date.now());
  assert.deepEqual(order, ["token", "usage:root", "limit:user-1", "issue:root"]);
  assert.deepEqual(writes, ["deleteMany", "create"]);
});

it("answers 401 for a missing, malformed, retired, unknown or revoked token before the limit or any write", async () => {
  for (const value of [null, "Token abc", "Bearer nope", `Bearer hs_${"a".repeat(43)}`, `Bearer ho_${"a".repeat(43)}`]) {
    const { request, order, writes } = setup(rootRow);
    assert.deepEqual(await request(value), { ok: false, status: 401, reason: "user token required" }, String(value));
    assert.deepEqual(order, []);
    assert.deepEqual(writes, []);
  }
  for (const row of [null, { ...rootRow, revokedAt: new Date(0) }]) {
    const { request, order, writes } = setup(row);
    assert.deepEqual(await request(header), { ok: false, status: 401, reason: "invalid or revoked token" });
    assert.deepEqual(order, ["token"]);
    assert.deepEqual(writes, []);
  }
});

it("refuses a runner credential with 403 and stores nothing", async () => {
  const { request, writes } = setup(runnerRow);

  const result = await request(header);

  assert.deepEqual(result, { ok: false, status: 403, reason: "A runner credential cannot issue another credential." });
  assert.deepEqual(writes, []);
  assert.ok(!result.ok);
  assert.equal(restFailureResponse(result).status, 403);
});

it("answers 429 with Retry-After when the account budget is spent, without issuing", async () => {
  const { request, order, writes } = setup(rootRow, true);

  const result = await request(header);

  assert.ok(!result.ok);
  const response = restFailureResponse(result);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "30");
  assert.deepEqual(await response.json(), { error: "Too many requests.", code: "RATE_LIMITED", retryAfterSec: 30 });
  assert.deepEqual(order, ["token", "usage:root", "limit:user-1"]);
  assert.deepEqual(writes, []);
});
