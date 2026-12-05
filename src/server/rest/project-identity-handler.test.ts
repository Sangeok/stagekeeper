import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { newToken } from "@/server/tokens/api";
import type { UserTokenRecord } from "@/server/tokens/contracts";
import { makeProjectIdentityFor, type ProjectIdentityDeps } from "./project-identity-handler";
import { NOT_SELECTED_REASON } from "../projects/access-query";
import { OWNERSHIP_UNAVAILABLE_REASON } from "../projects/api";

const { plain: rawToken, hash: tokenHash } = newToken();
const authorizationHeader = `Bearer ${rawToken}`;
const tokenRecord: UserTokenRecord = { id: "user-token", userId: "user1", expiresAt: null, revokedAt: null, sessionApprovals: false, parentTokenId: null, parent: null };
const identityRow = { repoOwner: "Sangeok", repo: "stagekeeper", branch: "dev", name: "stagekeeper", slug: "stagekeeper" };

type Options = {
  tokenRecord?: UserTokenRecord | null;
  projectId?: string | null;
  access?: Awaited<ReturnType<ProjectIdentityDeps["projectAccess"]>>;
  identityRow?: Awaited<ReturnType<ProjectIdentityDeps["findProjectIdentity"]>>;
};

function setup(options: Options = {}) {
  const calls: { tokenHashes: string[]; slugs: [string, string][]; projectIds: string[]; identityIds: string[] } = {
    tokenHashes: [], slugs: [], projectIds: [], identityIds: [],
  };
  const deps: ProjectIdentityDeps = {
    requestLimit: async () => null,
    findUserTokenByHash: async (hash) => {
      calls.tokenHashes.push(hash);
      return options.tokenRecord === undefined ? tokenRecord : options.tokenRecord;
    },
    projectFor: async (slug, userId) => {
      calls.slugs.push([slug, userId]);
      return options.projectId === undefined ? "project-1" : options.projectId;
    },
    projectAccess: async (projectId) => {
      calls.projectIds.push(projectId);
      return options.access ?? { plan: "pro", available: true };
    },
    findProjectIdentity: async (projectId) => {
      calls.identityIds.push(projectId);
      return options.identityRow === undefined ? identityRow : options.identityRow;
    },
  };
  return { projectIdentityFor: makeProjectIdentityFor(deps), calls, deps };
}

describe("projectIdentityFor", () => {
  const invalidHeaders = [
    { name: "missing authorization", header: null },
    { name: "empty authorization", header: "" },
    { name: "a non-Bearer scheme", header: `Basic ${rawToken}` },
    { name: "a malformed token", header: "Bearer hu_invalid" },
    { name: "a retired project token", header: `Bearer hs_${"a".repeat(43)}` },
    { name: "a retired owner token", header: `Bearer ho_${"a".repeat(43)}` },
  ];
  for (const { name, header } of invalidHeaders) {
    it(`returns 401 for ${name} without querying the database`, async () => {
      const { projectIdentityFor, calls } = setup();

      const result = await projectIdentityFor(header, "mine");

      assert.deepEqual(result, { ok: false, status: 401, reason: "bearer token required" });
      assert.deepEqual(calls, { tokenHashes: [], slugs: [], projectIds: [], identityIds: [] });
    });
  }

  it("returns 401 for an unknown token without resolving the project", async () => {
    const { projectIdentityFor, calls } = setup({ tokenRecord: null });

    const result = await projectIdentityFor(authorizationHeader, "mine");

    assert.deepEqual(result, { ok: false, status: 401, reason: "invalid or revoked token" });
    assert.deepEqual(calls, { tokenHashes: [tokenHash], slugs: [], projectIds: [], identityIds: [] });
  });

  it("returns 401 for a revoked token without resolving the project", async () => {
    const { projectIdentityFor, calls } = setup({
      tokenRecord: { ...tokenRecord, revokedAt: new Date("2026-01-01T00:00:00Z") },
    });

    const result = await projectIdentityFor(authorizationHeader, "mine");

    assert.deepEqual(result, { ok: false, status: 401, reason: "invalid or revoked token" });
    assert.deepEqual(calls, { tokenHashes: [tokenHash], slugs: [], projectIds: [], identityIds: [] });
  });

  it("returns 403 and the lock reason for a selected-out project without reading the project", async () => {
    const { projectIdentityFor, calls } = setup({
      access: { plan: "free", available: false, code: "not-selected", reason: NOT_SELECTED_REASON },
    });

    const result = await projectIdentityFor(authorizationHeader, "mine");

    assert.deepEqual(result, { ok: false, status: 403, reason: NOT_SELECTED_REASON });
    assert.deepEqual(calls, { tokenHashes: [tokenHash], slugs: [["mine", "user1"]], projectIds: ["project-1"], identityIds: [] });
  });

  it("returns the five identity fields — and no language — after authentication", async () => {
    const { projectIdentityFor, calls } = setup();

    const result = await projectIdentityFor(authorizationHeader, "mine");

    assert.deepEqual(result, {
      ok: true,
      project: { owner: "Sangeok", repo: "stagekeeper", branch: "dev", name: "stagekeeper", slug: "stagekeeper" },
    });
    assert.ok(result.ok && !("language" in result.project));
    assert.deepEqual(calls, {
      tokenHashes: [tokenHash], slugs: [["mine", "user1"]], projectIds: ["project-1"], identityIds: ["project-1"],
    });
  });

  it("returns 403 when the project vanished after access passed", async () => {
    const { projectIdentityFor } = setup({ identityRow: null });

    const result = await projectIdentityFor(authorizationHeader, "mine");

    assert.deepEqual(result, { ok: false, status: 403, reason: OWNERSHIP_UNAVAILABLE_REASON });
  });

  it("propagates a database failure instead of reporting it as an auth error", async () => {
    const { projectIdentityFor, deps } = setup();
    const databaseError = new Error("database unavailable");
    deps.findProjectIdentity = async () => { throw databaseError; };

    await assert.rejects(projectIdentityFor(authorizationHeader, "mine"), (error) => error === databaseError);
  });

  it("returns 401 naming the fix when no project is given", async () => {
    const { projectIdentityFor, calls } = setup();

    const result = await projectIdentityFor(authorizationHeader);

    assert.equal(result.ok === false && result.status, 401);
    assert.match(result.ok === false ? result.reason : "", /^project required: send harness\.json project\.slug as project/);
    assert.deepEqual(calls, { tokenHashes: [tokenHash], slugs: [], projectIds: [], identityIds: [] });
  });

  it("returns 403 for a slug the caller does not own, and never reads the project", async () => {
    const { projectIdentityFor, calls } = setup({ projectId: null });

    const result = await projectIdentityFor(authorizationHeader, "theirs");

    assert.deepEqual(result, { ok: false, status: 403, reason: "not the owner of this project" });
    assert.deepEqual(calls.slugs, [["theirs", "user1"]]);
    assert.deepEqual(calls.projectIds, []);
    assert.deepEqual(calls.identityIds, []);
  });
});
