import assert from "node:assert/strict";
import { it } from "node:test";
import type { ReactElement } from "react";
import { hashToken, newToken } from "../../src/server/tokens/api";
import * as result from "../../src/fsd/shared/api/result";
import { registerWebProject } from "../../src/server/projects/registration-service";
import * as management from "../../src/server/tokens/rename-token";
import { Prisma } from "../../src/generated/prisma/client";
import { loadModule } from "./fixtures/load-module";

const plainObject = (value: unknown) => JSON.parse(JSON.stringify(value));
function loader(imports: Record<string, unknown>) {
  return <T>(path: string): T => loadModule<T>(path, imports);
}

it("actual user issuance and revocation preserve session scope, name defaults and hash-only storage", async () => {
  const rows: Record<string, unknown>[] = []; const revoked: unknown[] = []; const refreshed: string[] = [];
  let guards = 0;
  const load = loader({
    "next/cache": { revalidatePath: (path: string) => refreshed.push(path) },
    "@/server/auth/guard": { requireUser: async () => { guards++; return { userId: "u" }; } },
    "@/server/db": { prisma: { userToken: { create: async ({ data }: { data: Record<string, unknown> }) => rows.push(data), updateMany: async (args: unknown) => revoked.push(plainObject(args)) } } },
    "@/fsd/shared/api/result": result, "@/fsd/shared/routes/user-tokens": { userTokensPath: () => "/settings/tokens" },
    "@/server/tokens/api": { ...management, newToken },
  });
  const action = load<typeof import("../../src/fsd/features/manage-user-token/api/manage-user-token.server")>("src/fsd/features/manage-user-token/api/manage-user-token.server.ts");
  for (const label of [" laptop ", "laptop", "  "]) {
    const response = await action.issueUserToken(label); assert.ok(response.success);
    const row = rows.at(-1)!; assert.equal(row.userId, "u"); assert.equal(row.hash, hashToken(response.data.token));
    assert.equal(row.label, label.trim() || "token"); assert.ok(row.usageTrackingStartedAt instanceof Date);
    assert.equal(row.expiresAt, null); assert.equal("lastUsedAt" in row, false); assert.equal(JSON.stringify(row).includes(response.data.token), false);
  }
  assert.equal(rows.length, 3); assert.equal(revoked.length, 0);
  await action.revokeUserToken("old");
  assert.deepEqual((revoked[0] as { where: unknown }).where, { id: "old", userId: "u" });
  assert.equal(guards, 4); assert.deepEqual(refreshed, Array(4).fill("/settings/tokens"));
});

it("actual web project action creates only a new project and issues no token", async () => {
  for (const existing of [false, true]) {
    const creates: Prisma.ProjectCreateArgs[] = []; let minted = 0;
    const transaction = {
      $queryRaw: async () => [],
      user: { findUniqueOrThrow: async () => ({ login: "owner", projectAvailabilityVersion: 0, subscription: null }), updateMany: async () => ({ count: 1 }) },
      projectAvailabilityEvent: { create: async () => ({}) },
      project: {
        findMany: async () => existing ? [{ id: "old", slug: "mine", ownerUserId: "u", repoOwner: "owner", repo: "repo", available: true, disconnectedAt: null }] : [],
        create: async (args: Prisma.ProjectCreateArgs) => { creates.push(args); return { id: "p" }; },
      },
      userToken: { create: async () => { minted++; return {}; } },
    } as unknown as Prisma.TransactionClient;
    const prisma = { $transaction: async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => run(transaction) } as unknown as Parameters<typeof registerWebProject>[0];
    const load = loader({
      "@/server/auth/guard": { requireUser: async () => ({ userId: "u" }) },
      "@/server/tokens/api": { newToken: () => { minted++; return newToken(); } },
      "@/server/projects/api.server": { registerWebProject: (input: Parameters<typeof registerWebProject>[1]) => registerWebProject(prisma, input) },
    });
    const action = load<typeof import("../../src/fsd/features/create-project/api/create-project.server")>("src/fsd/features/create-project/api/create-project.server.ts");
    const form = new FormData(); for (const [key, value] of Object.entries({ slug: "mine", owner: "owner", repo: "repo" })) form.set(key, value);
    const response = await action.createProject({ status: "idle" }, form);
    assert.equal(response.status, existing ? "existing" : "created"); assert.equal(creates.length, existing ? 0 : 1);
    assert.deepEqual(Object.keys(response).sort(), ["slug", "status"]);
    assert.equal(minted, 0);
    if (!existing) assert.equal("tokens" in creates[0].data, false);
  }
});

it("actual web list route enforces the user scope, passes usage fields without usage writes and offers the switch by plan", async () => {
  const queries: { kind: string; args: unknown }[] = []; const guards: string[] = [];
  const token = { id: "t", label: "laptop", createdAt: new Date(), revokedAt: null, expiresAt: null, lastUsedAt: new Date(), usageTrackingStartedAt: null, sessionApprovals: true };
  const delegate = (kind: string) => ({ findMany: async (args: unknown) => { queries.push({ kind, args: plainObject(args) }); return [token]; }, updateMany: async () => { assert.fail("web list must not write usage"); } });
  const PageComponent = () => null;
  const noop = async () => { assert.fail("list rendering must not invoke a mutation"); };
  const shown: unknown[] = [];
  for (const plan of ["pro", "free"] as const) {
    const load = loader({
      "@/server/db": { prisma: { userToken: delegate("user") } },
      "@/server/auth/guard": { requireUser: async () => { guards.push("user"); return { userId: "u" }; } },
      "@/server/public-url": { mcpUrl: () => "http://example.test/api/mcp" },
      "@/fsd/pages/user-tokens/index.server": { UserTokensPage: PageComponent },
      "@/fsd/features/manage-user-token/index.server": { issueUserToken: noop, revokeUserToken: noop, renameUserToken: noop, setSessionApprovals: noop },
      "@/fsd/widgets/app-header": { AppHeader: () => null }, "@/fsd/widgets/app-header/index.server": { loadHeaderUser: async () => ({ login: "owner", plan }) },
    });
    const userPage = load<{ default: () => Promise<ReactElement> }>("src/app/(app)/settings/tokens/page.tsx");
    const element = await userPage.default();
    const props = (element.props as { children: ReactElement[] }).children[1].props as { tokens: unknown[]; approvals: string; setSessionApprovals: unknown };
    assert.equal(props.tokens[0], token); assert.equal(props.setSessionApprovals, noop);
    shown.push(props.approvals);
  }
  assert.deepEqual(shown, ["switch", "hidden"]);
  assert.deepEqual(guards, ["user", "user"]);
  for (const query of queries) {
    assert.deepEqual(query, { kind: "user", args: { where: { userId: "u", parentTokenId: null }, select: { id: true, label: true, createdAt: true, revokedAt: true, expiresAt: true, lastUsedAt: true, usageTrackingStartedAt: true, sessionApprovals: true }, orderBy: { createdAt: "desc" } } });
  }
});

it("web action registers once without a token and preserves single-attempt collision/error behavior", async () => {
  for (const error of [new Prisma.PrismaClientKnownRequestError("collision", { code: "P2002", clientVersion: "7.10.0", meta: { target: ["slug"] } }), new Error("storage failed")]) {
    let minted = 0, attempts = 0, registrations = 0;
    const prisma = { $transaction: async () => { attempts++; throw error; } } as unknown as Parameters<typeof registerWebProject>[0];
    const load = loader({
      "@/server/auth/guard": { requireUser: async () => ({ userId: "u" }) },
      "@/server/tokens/api": { newToken: () => { minted++; return newToken(); } },
      "@/server/projects/api.server": { registerWebProject: (input: Parameters<typeof registerWebProject>[1]) => {
        registrations++; assert.deepEqual(Object.keys(input).sort(), ["branch", "name", "owner", "repo", "slug", "userId"]);
        return registerWebProject(prisma, input);
      } },
    });
    const action = load<typeof import("../../src/fsd/features/create-project/api/create-project.server")>("src/fsd/features/create-project/api/create-project.server.ts");
    const form = new FormData(); for (const [key, value] of Object.entries({ slug: "mine", owner: "owner", repo: "repo" })) form.set(key, value);
    const pending = action.createProject({ status: "idle" }, form);
    if (error instanceof Prisma.PrismaClientKnownRequestError) assert.deepEqual(JSON.parse(JSON.stringify(await pending)), { status: "error", error: "'mine' is already taken." });
    else await assert.rejects(pending, e => e === error);
    assert.equal(attempts, 1); assert.equal(registrations, 1); assert.equal(minted, 0);
  }
});
