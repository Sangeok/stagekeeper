import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { notFound, redirect } from "next/navigation";
import ts from "typescript";
import { defaultGraph } from "../../packages/app-core/pipeline/pipeline.mjs";
import type * as BacklogActions from "@/fsd/features/edit-backlog/index.server";
import type * as PipelineActions from "@/fsd/features/edit-pipeline/index.server";
import type * as ReviewActions from "@/fsd/features/review-gate/index.server";
import type * as ProposeActions from "@/fsd/features/propose-item/index.server";
import * as results from "@/fsd/shared/api/result";
import * as routes from "@/fsd/shared/routes/project";
import { loadModule } from "./fixtures/load-module";
import { backlogPath, guardedActions, pipelinePath, proposePath, reviewPath, type GuardedActionName } from "./fixtures/guarded-actions";

const guardPath = "src/server/auth/guard.ts";
const malformedSlugs: unknown[] = [undefined, null, 3, [], {}, { not: "mine" }, "", " \n "];
const timestamp = new Date(0).toISOString();

type ActionName = keyof typeof BacklogActions | keyof typeof PipelineActions
  | keyof typeof ReviewActions | keyof typeof ProposeActions;
type ActionCase = { file: string; name: ActionName; args: () => unknown[]; paths: unknown[][]; result: unknown };
const backlogPaths = [["/p/mine/backlog"]];
const reviewPaths = [["/p/mine"], ["/p/mine/inbox"], ["/p/mine/items/KEY"]];

function backlogForm() {
  const form = new FormData();
  for (const [name, value] of Object.entries({ title: "Title", source: "Evidence", area: "src", type: "fix", typeBefore: "fix" })) form.set(name, value);
  return form;
}

const cases: Record<GuardedActionName, Pick<ActionCase, "args" | "paths" | "result">> = {
  addBacklogItem: { args: () => [{ status: "idle" }, backlogForm()], paths: backlogPaths, result: { status: "saved" } },
  updateBacklogItem: { args: () => ["KEY", { status: "idle" }, backlogForm()], paths: backlogPaths, result: { status: "saved" } },
  removeBacklogItem: { args: () => ["KEY"], paths: backlogPaths, result: { status: "saved" } },
  savePipeline: { args: () => [{ pipelineId: "default", definition: { steps: defaultGraph("pro").nodes, gates: defaultGraph("pro").gates }, expectedVersion: 0 }], paths: [[routes.PROJECT_LAYOUT_REVALIDATE_PATH, "layout"]], result: { status: "success", pipelineId: "default", version: 1 } },
  retryAcceptance: { args: () => [{ key: "KEY", expectedUpdatedAt: timestamp }], paths: reviewPaths, result: results.success() },
  humanTransition: { args: () => [{ key: "KEY", to: "on_hold", result: "", expectedUpdatedAt: timestamp }], paths: reviewPaths, result: results.success() },
  approveGate: { args: () => [{ key: "KEY", gate: "before-implement", expectedUpdatedAt: timestamp }], paths: reviewPaths, result: results.success() },
  discardItem: { args: () => ["KEY", timestamp], paths: reviewPaths.slice(0, 2), result: results.success() },
  proposeItem: { args: () => [{ key: "KEY", agent: "dev", reason: "Evidence", pipelineId: "default" }], paths: [[routes.PROJECT_LAYOUT_REVALIDATE_PATH, "layout"]], result: results.success() },
};
const actions: ActionCase[] = guardedActions.map(({ file, name }) => ({ file, name, ...cases[name] }));

type GuardOptions = {
  session?: "owner" | "guest";
  project?: "owned" | "foreign" | "missing";
  access?: "available" | "not-selected" | "disconnected";
  fault?: "auth" | "project" | "access";
  service?: "success" | "refused";
  account?: "deleted";
  sessionVersion?: number;
  accountVersion?: number;
  restricted?: boolean;
};

function guardFixture(options: GuardOptions = {}) {
  const events: string[] = [];
  const queries: { where: { ownerUserId: string; slug: unknown }; select: { id: boolean } }[] = [];
  const mutations: { name: string; args: unknown[] }[] = [];
  const revalidated: unknown[][] = [];
  const exception = new Error("fixture failure");
  const reason = options.access === "disconnected" ? "Disconnected" : "Not selected";
  const step = (name: string) => { events.push(name); if (name === options.fault) throw exception; };
  const mutation = (name: string, result: unknown = { ok: true, item: null }) => async (...args: unknown[]) => {
    mutations.push({ name, args });
    return options.service === "refused" ? { ok: false, reason } : result;
  };
  const prisma = {
    user: { findUnique: async () => options.account === "deleted" ? null : { webSessionVersion: options.accountVersion ?? 0, restrictedAt: options.restricted ? new Date(0) : null } },
    project: { findFirst: async (query: (typeof queries)[number]) => {
      step("project"); queries.push(query);
      return options.project === "foreign" || options.project === "missing" ? null : { id: "owned-project" };
    } },
  };
  const entitlement = {
    projectAccess: async (projectId: string) => {
      step("access"); assert.equal(projectId, "owned-project");
      return { available: options.access === undefined || options.access === "available", reason };
    },
    planForProject: async () => "pro",
  };
  const guards = loadModule<typeof import("@/server/auth/guard")>(guardPath, {
    "next/navigation": { notFound, redirect }, "@/server/db": { prisma }, "@/server/projects/api.server": entitlement,
    "./config.base": { ACCOUNT_SETTINGS_PATH: "/settings/account" },
    "./index": { auth: async () => {
      step("auth");
      return options.session === "guest" ? null : { user: { id: "viewer", webSessionVersion: options.sessionVersion ?? 0 } };
    } },
  });
  const dependencies: Record<string, unknown> = {
    "@/server/auth/guard": guards,
    "next/cache": { revalidatePath: (...args: unknown[]) => revalidated.push(args) },
    "@/server/db": { prisma }, "@/server/projects/api.server": entitlement,
    "@/fsd/shared/api/result": results, "@/fsd/shared/routes/project": routes,
    "@/server/pipeline/api.server": Object.fromEntries(["addBacklog", "updateBacklog", "removeBacklog", "retryAcceptance", "transition", "gate", "discard", "propose"].map(name => [name, mutation(name)])),
    "@/server/pipeline/api": { savePipelineDefinition: mutation("savePipeline", { status: "success", pipelineId: "default", version: 1 }) },

  };
  return { guards, dependencies, events, queries, mutations, revalidated, exception, reason };
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "digest" in error && error.digest === "NEXT_HTTP_ERROR_FALLBACK;404";
}

function isLoginRedirect(error: unknown): boolean {
  return typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string"
    && error.digest.startsWith("NEXT_REDIRECT;") && error.digest.includes(";/login;");
}

function assertNoMutation(fixture: ReturnType<typeof guardFixture>) {
  assert.deepEqual(fixture.mutations, []);
  assert.deepEqual(fixture.revalidated, []);
}

function callAction(target: ActionCase, fixture: ReturnType<typeof guardFixture>, slug: unknown) {
  const loaded = loadModule<Record<ActionName, (...args: unknown[]) => Promise<unknown>>>(target.file, fixture.dependencies);
  return loaded[target.name](slug, ...target.args());
}

it("rejects malformed project slugs before project lookup", async () => {
  for (const name of ["requireProjectOwner", "requireProjectWrite"] as const) {
    for (const raw of malformedSlugs) {
      const fixture = guardFixture();
      await assert.rejects(fixture.guards[name](raw as string), isNotFound);
      assert.deepEqual(fixture.events, ["auth"]);
      assert.deepEqual(fixture.queries, []);
    }
  }
});

it("authenticates before slug validation and preserves the exact owner-scoped selector", async () => {
  for (const name of ["requireProjectOwner", "requireProjectWrite"] as const) {
    for (const raw of [...malformedSlugs, "mine"]) {
      const fixture = guardFixture({ session: "guest" });
      await assert.rejects(fixture.guards[name](raw as string), isLoginRedirect);
      assert.deepEqual(fixture.events, ["auth"]);
    }
    for (const slug of ["mine", " mine "]) {
      const fixture = guardFixture();
      await fixture.guards[name](slug);
      assert.deepEqual(JSON.parse(JSON.stringify(fixture.queries)), [{ where: { ownerUserId: "viewer", slug }, select: { id: true } }]);
    }
  }
});

it("sends a session whose account was deleted to the route that clears it, before any project lookup", async () => {
  const cleared = (error: unknown) => typeof error === "object" && error !== null && "digest" in error
    && typeof error.digest === "string" && error.digest.includes(";/api/auth/session-ended;");
  for (const name of ["requireUser", "requireProjectOwner", "requireProjectWrite"] as const) {
    const fixture = guardFixture({ account: "deleted" });
    await assert.rejects(fixture.guards[name]("mine"), cleared);
    assert.deepEqual(fixture.events, ["auth"]);
    assert.deepEqual(fixture.queries, []);
  }
});

it("stops an action before any project mutation when the session version changed after authentication", async () => {
  const stale = guardFixture({ sessionVersion: 1, accountVersion: 2 });
  await assert.rejects(callAction(actions[0], stale, "mine"), error => typeof error === "object" && error !== null &&
    "digest" in error && typeof error.digest === "string" && error.digest.includes(";/api/auth/session-ended;"));
  assert.deepEqual(stale.queries, []);
  assertNoMutation(stale);
  const current = guardFixture({ sessionVersion: 2, accountVersion: 2 });
  assert.deepEqual(structuredClone(await callAction(actions[0], current, "mine")), actions[0].result);
  assert.equal(current.mutations.length, 1);
});

it("permits account management but stops protected project reads and actions before lookup when the member is restricted", async () => {
  const restricted = guardFixture({ restricted: true });
  assert.deepEqual(structuredClone(await restricted.guards.requireAccount()), { userId: "viewer", webSessionVersion: 0, restricted: true });
  const accountRedirect = (error: unknown) => typeof error === "object" && error !== null && "digest" in error
    && typeof error.digest === "string" && error.digest.includes(";/settings/account;");
  await assert.rejects(restricted.guards.requireProjectOwner("mine"), accountRedirect);
  await assert.rejects(callAction(actions[0], restricted, "mine"), accountRedirect);
  assert.deepEqual(restricted.queries, []);
  assertNoMutation(restricted);
});

it("keeps owner reads available while write guards reject unavailable projects", async () => {
  for (const access of ["not-selected", "disconnected"] as const) {
    const fixture = guardFixture({ access });
    assert.deepEqual(JSON.parse(JSON.stringify(await fixture.guards.requireProjectOwner("mine"))), { userId: "viewer", projectId: "owned-project" });
    assert.deepEqual(fixture.events, ["auth", "project"]);
    assert.deepEqual(JSON.parse(JSON.stringify(await fixture.guards.requireProjectWrite("mine"))), { ok: false, reason: fixture.reason });
  }
});

it("preserves auth, lookup and availability exceptions without subsequent work", async () => {
  for (const name of ["requireProjectOwner", "requireProjectWrite"] as const) {
    for (const fault of ["auth", "project", "access"] as const) {
      if (name === "requireProjectOwner" && fault === "access") continue;
      const fixture = guardFixture({ fault });
      await assert.rejects(fixture.guards[name]("mine"), error => error === fixture.exception);
      assert.deepEqual(fixture.events, fault === "auth" ? ["auth"] : fault === "project" ? ["auth", "project"] : ["auth", "project", "access"]);
      assertNoMutation(fixture);
    }
  }
});

for (const target of actions) {
  it(`${target.name} rejects malformed slugs through its existing precheck or the real guard`, async () => {
    for (const slug of malformedSlugs) {
      const fixture = guardFixture();
      const response = callAction(target, fixture, slug);
      const prechecked = (target.file === reviewPath || target.file === proposePath) && (typeof slug !== "string" || slug.length === 0);
      if (prechecked) {
        const message = target.file === proposePath ? "Couldn't put it on the board. Try again." : "The board changed. Refresh and try again.";
        assert.deepEqual(await response, results.failure(message));
      } else await assert.rejects(response, isNotFound);
      assert.deepEqual(fixture.events, prechecked ? [] : ["auth"]);
      assert.deepEqual(fixture.queries, []);
      assertNoMutation(fixture);
    }
  });

  it(`${target.name} stops guests and non-owners before mutations and cache invalidation`, async () => {
    for (const options of [{ session: "guest" }, { project: "foreign" }, { project: "missing" }] as const) {
      const fixture = guardFixture(options);
      await assert.rejects(callAction(target, fixture, "mine"), "session" in options ? isLoginRedirect : isNotFound);
      assert.deepEqual(fixture.events, "session" in options ? ["auth"] : ["auth", "project"]);
      assertNoMutation(fixture);
    }
  });

  it(`${target.name} retains its successful result, trusted scope and exact revalidation paths`, async () => {
    const fixture = guardFixture();
    const result = await callAction(target, fixture, "mine");
    assert.deepEqual(structuredClone(result), target.result);
    assert.deepEqual(fixture.revalidated, target.paths);
    assert.equal(fixture.mutations.length, 1);
    const args = fixture.mutations[0].args;
    if (target.file === pipelinePath) {
      const input = args[1] as { projectId: string; userId: string };
      assert.equal(input.projectId, "owned-project"); assert.equal(input.userId, "viewer");
    } else assert.equal(args[0], "owned-project");
  });

  it(`${target.name} preserves its unavailable-project policy`, async () => {
    for (const access of ["not-selected", "disconnected"] as const) {
      const fixture = guardFixture({ access });
      const response = await callAction(target, fixture, "mine");
      const expected = target.file === backlogPath ? { status: "error", error: fixture.reason }
        : target.file === pipelinePath ? { status: "error", reason: fixture.reason } : results.failure(fixture.reason);
      assert.deepEqual(JSON.parse(JSON.stringify(response)), expected);
      assert.equal(fixture.mutations.length, 0);
      assert.deepEqual(fixture.revalidated, []);
      assert.ok(fixture.events.includes("access"));
    }
  });
}

const routeFiles = ["layout.tsx", "page.tsx", "backlog/page.tsx", "history/page.tsx", "inbox/page.tsx", "items/[key]/page.tsx", "pipeline/page.tsx"];
for (const leaf of routeFiles) {
  it(`${leaf} awaits the real owner guard before loading protected content`, async () => {
    const file = `src/app/(app)/p/[slug]/${leaf}`;
    const ast = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    for (const scenario of ["malformed", "guest", "foreign", "missing"] as const) {
      const fixture = guardFixture(scenario === "guest" ? { session: "guest" } : scenario === "foreign" || scenario === "missing" ? { project: scenario } : {});
      const dependencies: Record<string, unknown> = {};
      const unexpected = () => assert.fail(`protected content ran before authorization: ${leaf}`);
      for (const node of ast.statements) {
        if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier) || node.importClause?.isTypeOnly) continue;
        dependencies[node.moduleSpecifier.text] = new Proxy({}, { get: () => unexpected });
      }
      dependencies["@/server/auth/guard"] = fixture.guards;
      const route = loadModule<{ default: (input: unknown) => Promise<unknown> }>(file, dependencies);
      await assert.rejects(route.default({ params: Promise.resolve({ slug: scenario === "malformed" ? { not: "mine" } : "mine", key: "KEY" }), searchParams: Promise.resolve({}), children: null }), scenario === "guest" ? isLoginRedirect : isNotFound);
      assert.deepEqual(fixture.events, scenario === "foreign" || scenario === "missing" ? ["auth", "project"] : ["auth"]);
      assertNoMutation(fixture);
    }
  });
}
