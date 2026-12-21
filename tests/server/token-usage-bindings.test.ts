import assert from "node:assert/strict";
import { it } from "node:test";
import { newToken } from "../../src/server/tokens/api";
import * as auth from "../../src/server/mcp/auth";
import * as templatesQuery from "../../src/server/rest/templates-handler";
import * as identityQuery from "../../src/server/rest/project-identity-handler";
import * as runbookQuery from "../../src/server/rest/runbook-handler";
import * as restScope from "../../src/server/rest/scope";
import * as usageQuery from "../../src/server/tokens/usage-recorder";
import * as access from "../../src/server/projects/access-query";
import { projectForUser } from "../../src/server/projects/api";
import { findUserTokenByHash } from "../../src/server/tokens/api";
import { registerRepositoryProject } from "../../src/server/projects/api";
import { restFailureResponse } from "../../src/server/rest/api";
import { Prisma } from "../../src/generated/prisma/client";
import { loadModule } from "./fixtures/load-module";

type Handler = (request: Request) => Promise<Response>;
type Verifier = ReturnType<typeof auth.makeVerifyToken>;
const plainObject = (value: unknown) => JSON.parse(JSON.stringify(value));

type FixtureOptions = { revoked?: boolean; unknown?: boolean; unavailable?: boolean; restricted?: boolean; recordFailure?: boolean; lookupFailure?: boolean; expired?: boolean; parentRevoked?: boolean; parentExpired?: boolean };

function fixture(options: FixtureOptions = {}) {
  const usage: { where: { id: string } }[] = [];
  const reads: unknown[] = [];
  const tokens = { root: newToken(), runner: newToken(), legacyAgent: { plain: `hs_${"a".repeat(43)}` }, legacyOwner: { plain: `ho_${"o".repeat(43)}` } };
  const ended = (flag: boolean | undefined, expired: boolean | undefined) => ({ revokedAt: flag ? new Date() : null, expiresAt: expired ? new Date(0) : null });
  type Row = { id: string; parentTokenId: string | null; parent: { revokedAt: Date | null; expiresAt: Date | null } | null };
  const rows = new Map<string, Row>([
    [tokens.root.hash, { id: "user-id", parentTokenId: null, parent: null }],
    [tokens.runner.hash, { id: "runner-id", parentTokenId: "user-id", parent: ended(options.parentRevoked, options.parentExpired) }],
  ]);
  const userToken = {
    findUnique: async (args: { where: { hash: string; user?: { restrictedAt: null } }; select: unknown }) => {
      reads.push(args); if (options.lookupFailure) throw new Error("credential lookup failed");
      const row = options.unknown || (options.restricted && args.where.user?.restrictedAt === null) ? undefined : rows.get(args.where.hash);
      return row ? { ...row, userId: "u", sessionApprovals: true, ...ended(options.revoked, options.expired) } : null;
    },
    updateMany: async (args: { where: { id: string } }) => { usage.push(plainObject(args)); if (options.recordFailure) throw new Error("private storage error"); return { count: 1 }; },
  };
  const prisma = {
    templateChannel: { findUniqueOrThrow: async () => ({ mode: "legacy" }) },
    $transaction: async () => ({ status: "existing", projectId: "p", slug: "mine" }),
    userToken,
    project: {
      findFirst: async ({ where }: { where: { slug: string; ownerUserId: string } }) => where.slug === "mine" && where.ownerUserId === "u" ? { id: "p" } : null,
      findUnique: async () => ({ repoOwner: "owner", repo: "repo", branch: "main", name: "Project", slug: "mine", disconnectedAt: null }),
      update: async () => ({}),
    }, template: { findMany: async () => [{ path: "CLAUDE.md", body: "test runbook" }] },
  };
  const common: Record<string, unknown> = {
    "server-only": {}, "@/server/db": { prisma }, "./db": { prisma },
    "./usage-recorder": usageQuery, "@/server/tokens/api": { ...usageQuery, findUserTokenByHash },
    "@/server/usage/api.server": { limitProjectRequest: async () => null, limitAccountRequest: async () => null },
    "@/server/usage/api": { consumeProjectRequestBudget: async () => null }, "./auth": auth, "./scope": restScope,
    "./templates-handler": templatesQuery, "./project-identity-handler": identityQuery, "./runbook-handler": runbookQuery,
    "@/generated/prisma/client": { Prisma }, "@/server/projects/api": { ...access, projectForUser, registerRepositoryProject,
      REPO_SEGMENT: /^[a-z]+$/, },
    "@/server/projects/api.server": {
      projectAccess: async () => options.unavailable ? { available: false, reason: "not selected" } : { available: true, plan: "pro" },
      projectForUser: (slug: string, userId: string) => projectForUser(slug, userId, prisma as never),
    },
    "@/server/agents/api": { createNextDeps: () => ({}) },
    "@/server/pipeline/api": { createBoardService: () => ({}), modelRoutingEnabled: () => false },
      "./views": {}, "./owner-gate": { createOwnerGate: () => async () => ({}) },
    "@/server/mcp/api": {}, "@/server/rest/api": { restFailureResponse },
    "@/fsd/shared/routes/project": { projectPath: (slug: string) => `/p/${slug}` },
    "mcp-handler": {
      createMcpHandler: () => async () => Response.json({ ok: true }),
      withMcpAuth: (_handler: Handler, verify: Verifier, config: { required: boolean }) => {
        assert.equal(config.required, true);
        return async (request: Request) => {
          const info = await verify(request, request.headers.get("authorization")?.slice(7));
          return Response.json(info ? { scopes: info.scopes, clientId: info.clientId, extra: info.extra } : { error: "unauthorized" }, { status: info ? 200 : 401 });
        };
      },
    },
  };
  function load<T>(path: string): T {
    return loadModule<T>(path, common, { Request, Response, URL });
  }
  const binder = load<{ recordTokenUsage: usageQuery.TokenUsageRecorder }>("src/server/tokens/usage.ts");
  common["@/server/tokens/api.server"] = { ...binder as object, findUserTokenByHash: (hash: string) => findUserTokenByHash(hash, prisma as never) };
  common["@/server/rest/api.server"] = {
    ...load<object>("src/server/rest/runbook.ts"), ...load<object>("src/server/rest/templates.ts"),
    ...load<object>("src/server/rest/project-identity.ts"), ...load<object>("src/server/rest/project-registration.ts"),
  };
  common["@/server/mcp/api.server"] = { ...load<object>("src/server/mcp/deps.ts"), ...load<object>("src/server/mcp/owner-deps.ts") };
  return { load, tokens, usage, reads };
}

it("all six production API compositions record the root credential ID and preserve response contracts", async () => {
  const f = fixture();
  for (const path of ["mcp", "mcp/owner"] as const) {
    const route = f.load<{ GET: Handler; POST: Handler }>(`src/app/api/${path}/route.ts`);
    assert.equal(route.GET, route.POST);
    for (const kind of ["root", "runner"] as const) for (const method of ["GET", "POST"] as const) {
      const before = f.usage.length;
      const response = await route[method](new Request(`http://example.test/api/${path}`, { method, headers: { authorization: `Bearer ${f.tokens[kind].plain}` } }));
      assert.equal(response.status, 200); assert.equal(f.usage.length, before + 1); assert.equal(f.usage.at(-1)?.where.id, "user-id");
      const body = await response.json();
      assert.deepEqual(Object.keys(body), ["scopes", "clientId", "extra"]);
      assert.deepEqual(body.scopes, ["agent"]);
      const credentialId = kind === "root" ? "user-id" : "runner-id";
      assert.equal(body.clientId, credentialId);
      assert.deepEqual(body.extra, { userId: "u", tokenId: "user-id", credentialId, delegated: kind === "runner", sessionApprovals: kind === "root" });
    }
  }
  for (const [path, method, keys] of [["templates", "GET", ["templates", "entitlement"]], ["project", "GET", ["project"]], ["runbook", "POST", ["ok"]], ["projects", "POST", ["project"]]] as const) {
    const route = f.load<Record<"GET" | "POST", Handler>>(`src/app/api/${path}/route.ts`);
    for (const kind of ["root", "runner"] as const) {
      const before = f.usage.length;
      const response = await route[method](new Request(`http://example.test/api/${path}?project=mine`, {
        method, headers: { authorization: `Bearer ${f.tokens[kind].plain}` },
        ...(method === "POST" ? { body: JSON.stringify({ project: "mine", version: "a".repeat(12), owner: "owner", repo: "repo" }) } : {}),
      }));
      const refused = path === "projects" && kind === "runner";
      assert.equal(response.status, refused ? 403 : 200, path); assert.deepEqual(Object.keys(await response.json()), refused ? ["error"] : [...keys]);
      assert.equal(f.usage.length, before + 1); assert.equal(f.usage.at(-1)?.where.id, "user-id");
    }
  }
  for (const read of f.reads) assert.equal((read as { select: { id: boolean } }).select.id, true);
});

it("denies active-looking root and runner credentials of a restricted member in both MCP and REST without recording use", async () => {
  const f = fixture({ restricted: true });
  for (const path of ["mcp", "mcp/owner", "project", "templates"] as const) {
    const route = f.load<{ GET: Handler }>(`src/app/api/${path}/route.ts`);
    for (const token of [f.tokens.root, f.tokens.runner]) {
      const response = await route.GET(new Request(`http://example.test/api/${path}?project=mine`, { headers: { authorization: `Bearer ${token.plain}` } }));
      assert.equal(response.status, 401, path);
    }
  }
  assert.deepEqual(f.usage, []);
});

it("REST routes record valid credentials before 401/403/body errors and never record invalid ones", async () => {
  for (const options of [{}, { recordFailure: true }, { unavailable: true }]) {
    const f = fixture(options); const original = console.warn;
    try {
      console.warn = () => { throw new Error("diagnostics failed"); };
      for (const [path, method] of [["templates", "GET"], ["project", "GET"], ["runbook", "POST"], ["projects", "POST"]] as const) {
        const route = f.load<Record<"GET" | "POST", Handler>>(`src/app/api/${path}/route.ts`);
        for (const project of [null, "foreign", "mine"]) {
          const before = f.usage.length;
          const url = `http://example.test/api/${path}${project ? `?project=${project}` : ""}`;
          const response = await route[method](new Request(url, { method, headers: { authorization: `Bearer ${f.tokens.root.plain}` }, ...(method === "POST" ? { body: path === "runbook" && project ? JSON.stringify({ project, version: "invalid" }) : "invalid-json" } : {}) }));
          assert.equal(f.usage.length, before + 1, path);
          assert.deepEqual(Object.keys(await response.json()), response.status === 200 ? path === "templates" ? ["templates", "entitlement"] : ["project"] : ["error"]);
          assert.equal(response.status, path === "projects" ? 400 : project === null ? 401 : project === "foreign" || options.unavailable ? 403 : path === "runbook" ? 400 : 200);
        }
      }
    } finally { console.warn = original; }
  }
  const routes = [["templates", "GET"], ["project", "GET"], ["runbook", "POST"], ["projects", "POST"], ["mcp", "GET"], ["mcp/owner", "POST"]] as const;
  const legacy = fixture();
  for (const [path, method] of routes) {
    const route = legacy.load<Record<"GET" | "POST", Handler>>(`src/app/api/${path}/route.ts`);
    for (const header of [null, "Bearer malformed", `Bearer ${legacy.tokens.legacyAgent.plain}`, `Bearer ${legacy.tokens.legacyOwner.plain}`]) {
      const response = await route[method](new Request(`http://example.test/api/${path}?project=mine`, { method, headers: header ? { authorization: header } : {}, ...(method === "POST" ? { body: "{}" } : {}) }));
      assert.equal(response.status, 401, `${path} ${header}`);
    }
  }
  assert.equal(legacy.reads.length, 0); assert.equal(legacy.usage.length, 0);
  for (const options of [{ revoked: true }, { unknown: true }, { expired: true }, { parentRevoked: true }, { parentExpired: true }]) {
    const f = fixture(options);
    const denied = options.parentRevoked || options.parentExpired ? [f.tokens.runner] : [f.tokens.root, f.tokens.runner];
    for (const [path, method] of routes) {
      const route = f.load<Record<"GET" | "POST", Handler>>(`src/app/api/${path}/route.ts`);
      for (const token of denied) {
        const response = await route[method](new Request(`http://example.test/api/${path}?project=mine`, { method, headers: { authorization: `Bearer ${token.plain}` }, ...(method === "POST" ? { body: "{}" } : {}) }));
        assert.equal(response.status, 401, `${path} ${JSON.stringify(options)}`);
      }
    }
    assert.equal(f.usage.length, 0);
  }
  const f = fixture({ lookupFailure: true });
  const route = f.load<{ GET: Handler }>("src/app/api/templates/route.ts");
  await assert.rejects(route.GET(new Request("http://example.test/api/templates", { headers: { authorization: `Bearer ${f.tokens.root.plain}` } })), /credential lookup failed/);
  assert.equal(f.usage.length, 0);
});
