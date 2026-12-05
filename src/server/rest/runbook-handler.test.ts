import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { runbookVersion } from "@harness/shared/templates/runbook.mjs";
import { newToken } from "@/server/tokens/api";
import type { UserTokenRecord } from "@/server/tokens/contracts";
import { makeRecordRunbook, type RunbookDeps } from "./runbook-handler";

const { plain: rawToken, hash: tokenHash } = newToken();
const authorizationHeader = `Bearer ${rawToken}`;
const tokenRecord: UserTokenRecord = { id: "user-token", userId: "user1", expiresAt: null, revokedAt: null, sessionApprovals: false, parentTokenId: null, parent: null };
const version = runbookVersion("# runbook\n");

type Options = {
  tokenRecord?: UserTokenRecord | null;
  access?: Awaited<ReturnType<RunbookDeps["projectAccess"]>>;
};

function setup(options: Options = {}) {
  const saved: { projectId: string; version: string }[] = [];
  const seenHashes: string[] = [];
  const deps: RunbookDeps = {
      templateMode: async () => "legacy",
      readRelease: async () => ({ ok: false, reason: "No versioned fixture" }),
      requestLimit: async () => null,
    findUserTokenByHash: async (hash) => {
      seenHashes.push(hash);
      return options.tokenRecord === undefined ? tokenRecord : options.tokenRecord;
    },
    projectFor: async (slug) => (slug === "mine" ? "project-1" : null),
    projectAccess: async () => options.access ?? { plan: "pro", available: true },
    saveRunbookVersion: async (projectId, value) => { saved.push({ projectId, version: value }); },
  };
  return { recordRunbook: makeRecordRunbook(deps), saved, seenHashes };
}

describe("recordRunbook", () => {
  it("stores the version against the named project", async () => {
    const { recordRunbook, saved, seenHashes } = setup();
    assert.deepEqual(await recordRunbook(authorizationHeader, { version, project: "mine" }), { ok: true });
    assert.deepEqual(saved, [{ projectId: "project-1", version }]);
    assert.deepEqual(seenHashes, [tokenHash]);
  });

  it("refuses a missing or malformed bearer token without writing", async () => {
    for (const header of [null, "Token abc", "Bearer nope", `Bearer hs_${"a".repeat(43)}`, `Bearer ho_${"a".repeat(43)}`]) {
      const { recordRunbook, saved, seenHashes } = setup();
      const result = await recordRunbook(header, { version, project: "mine" });
      assert.deepEqual(result, { ok: false, status: 401, reason: "bearer token required" });
      assert.deepEqual(saved, []);
      assert.deepEqual(seenHashes, []);
    }
  });

  it("refuses an unknown or revoked token without writing", async () => {
    for (const record of [null, { ...tokenRecord, revokedAt: new Date() }]) {
      const { recordRunbook, saved } = setup({ tokenRecord: record });
      const result = await recordRunbook(authorizationHeader, { version, project: "mine" });
      assert.deepEqual(result, { ok: false, status: 401, reason: "invalid or revoked token" });
      assert.deepEqual(saved, []);
    }
  });

  it("refuses a locked project without writing, preserving the reason", async () => {
    const { recordRunbook, saved } = setup({ access: { plan: "free", available: false, code: "not-selected", reason: "project cap reached" } });
    const result = await recordRunbook(authorizationHeader, { version, project: "mine" });
    assert.deepEqual(result, { ok: false, status: 403, reason: "project cap reached" });
    assert.deepEqual(saved, []);
  });

  it("refuses a body that is not a 12-hex version", async () => {
    for (const body of [{ project: "mine" }, { project: "mine", version: 1 }, { project: "mine", version: "" }, { project: "mine", version: "ZZZZZZZZZZZZ" }, { project: "mine", version: `${version}00` }]) {
      const { recordRunbook, saved } = setup();
      const result = await recordRunbook(authorizationHeader, body);
      assert.equal(result.ok, false);
      assert.equal(result.ok === false && result.status, 400);
      assert.deepEqual(saved, []);
    }
  });
});

describe("recordRunbook project scope", () => {
  const userHeader = authorizationHeader;

  function userSetup(options: { projectId?: string | null } = {}) {
    const saved: { projectId: string; version: string }[] = [];
    const slugs: [string, string][] = [];
    const deps: RunbookDeps = {
      templateMode: async () => "legacy",
      readRelease: async () => ({ ok: false, reason: "No versioned fixture" }),
      requestLimit: async () => null,
      findUserTokenByHash: async () => tokenRecord,
      projectFor: async (slug, userId) => {
        slugs.push([slug, userId]);
        return options.projectId === undefined ? "project-1" : options.projectId;
      },
      projectAccess: async () => ({ plan: "pro", available: true }),
      saveRunbookVersion: async (projectId, value) => { saved.push({ projectId, version: value }); },
    };
    return { recordRunbook: makeRecordRunbook(deps), saved, slugs };
  }

  it("takes the project from the body and stores the version against it", async () => {
    const { recordRunbook, saved, slugs } = userSetup();
    assert.deepEqual(await recordRunbook(userHeader, { version, project: "mine" }), { ok: true });
    assert.deepEqual(slugs, [["mine", "user1"]]);
    assert.deepEqual(saved, [{ projectId: "project-1", version }]);
  });

  it("refuses a body with no project, naming the fix, without writing", async () => {
    for (const body of [{ version }, { version, project: "" }, { version, project: 7 }]) {
      const { recordRunbook, saved, slugs } = userSetup();
      const result = await recordRunbook(userHeader, body);
      assert.equal(result.ok === false && result.status, 401);
      assert.match(result.ok === false ? result.reason : "", /^project required: send harness\.json project\.slug as project/);
      assert.deepEqual(slugs, []);
      assert.deepEqual(saved, []);
    }
  });

  it("refuses a project the caller does not own without writing", async () => {
    const { recordRunbook, saved } = userSetup({ projectId: null });
    const result = await recordRunbook(userHeader, { version, project: "theirs" });
    assert.deepEqual(result, { ok: false, status: 403, reason: "not the owner of this project" });
    assert.deepEqual(saved, []);
  });
});
