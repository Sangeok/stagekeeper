import assert from "node:assert/strict";
import { it } from "node:test";
import type { ReactElement } from "react";
import type { AccountUsageSnapshot } from "../../src/server/usage/account-usage-query";
import * as billingRoutes from "@/fsd/shared/routes/billing";
import { loadModule } from "./fixtures/load-module";

type View = { kind: "closed" | "available" | "manual" } | { kind: "subscribed"; plan: "pro"; state: "renews"; date: null };

class Redirected extends Error {
  constructor(readonly path: string) { super(path); }
}

function loadPage(options: { userId?: string; authFailure?: boolean; headerFailure?: boolean; snapshotFailure?: boolean; view?: View; syncFailure?: boolean; query?: Record<string, string> }) {
  const calls: string[] = [], diagnostics: unknown[] = [], syncs: string[] = [];
  const imports: Record<string, unknown> = {
    "@/fsd/pages/billing": { BillingPage: () => null }, "@/fsd/widgets/app-header": { AppHeader: () => null },
    "@/fsd/features/subscription/index.server": { getPro: async () => undefined, getMax: async () => undefined, manageSubscription: async () => undefined },
    "@/fsd/shared/routes/billing": billingRoutes,
    "next/navigation": { redirect: (path: string) => { throw new Redirected(path); } },
    "@/server/billing/api.server": {
      billingView: async (): Promise<View> => options.view ?? { kind: "closed" },
      syncUserSubscription: async (userId: string) => { syncs.push(userId); if (options.syncFailure) throw new Error("Polar details"); return true; },
    },
    "@/server/auth/guard": { requireUser: async () => { if (options.authFailure) throw new Error("Login redirect"); return { userId: options.userId ?? "first" }; } },
    "@/fsd/widgets/app-header/index.server": { loadHeaderUser: async () => { if (options.headerFailure) throw new Error("Header unavailable"); return { login: "fixture", plan: "pro" }; } },
    "@/server/usage/api.server": { accountUsage: async (userId: string): Promise<AccountUsageSnapshot> => {
      calls.push(userId); if (options.snapshotFailure) throw new Error("Private storage details");
      return { plan: "free", usage: { kind: "limited", percent: userId === "first" ? 95 : 25, resetAt: null } };
    } },
  };
  const exported = loadModule<{ default?: (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactElement<{ children: ReactElement[] }>> }>("src/app/(app)/billing/page.tsx", imports, { console: { error: (...args: unknown[]) => diagnostics.push(args) } });
  const page = exported.default; assert.ok(page);
  return { page: () => page({ searchParams: Promise.resolve(options.query ?? {}) }), calls, diagnostics, syncs };
}

it("billing binds the current session and uses one snapshot plan for header, matrix and percentage", async () => {
  for (const userId of ["first", "second"]) {
    const f = loadPage({ userId }); const children = (await f.page()).props.children;
    assert.deepEqual(f.calls, [userId]);
    assert.equal((children[0].props as { plan: string }).plan, "free");
    const props = children[1].props as AccountUsageSnapshot;
    assert.equal(props.plan, "free"); assert.ok(props.usage.kind === "limited"); assert.equal(props.usage.percent, userId === "first" ? 95 : 25);
  }
});

it("snapshot failure preserves the loaded plan and shows unavailable without swallowing auth or header failure", async () => {
  const f = loadPage({ snapshotFailure: true }); const children = (await f.page()).props.children;
  const props = children[1].props as AccountUsageSnapshot;
  assert.equal(props.plan, "pro"); assert.equal(props.usage.kind, "unavailable");
  assert.deepEqual(f.diagnostics, [["Could not read account usage"]]);
  for (const options of [{ authFailure: true }, { headerFailure: true }]) {
    const guarded = loadPage(options); await assert.rejects(guarded.page); assert.deepEqual(guarded.calls, []); assert.deepEqual(guarded.diagnostics, []);
  }
});

it("re-reads Polar once on the way back from checkout, then leaves the return query behind", async () => {
  const returnOf = async (options: Parameters<typeof loadPage>[0]) => {
    const f = loadPage({ ...options, query: { checkout_id: "anything", customer_session_token: "polar_cst_secret" } });
    const path = await f.page().then(() => null, (error: unknown) => (error instanceof Redirected ? error.path : null));
    return { path, syncs: f.syncs, calls: f.calls, diagnostics: f.diagnostics };
  };
  assert.deepEqual(await returnOf({ view: { kind: "available" } }), { path: "/billing?notice=confirming", syncs: ["first"], calls: [], diagnostics: [] });
  assert.deepEqual(await returnOf({ view: { kind: "subscribed", plan: "pro", state: "renews", date: null } }),
    { path: "/billing", syncs: ["first"], calls: [], diagnostics: [] });
  assert.deepEqual(await returnOf({ view: { kind: "closed" } }), { path: "/billing", syncs: ["first"], calls: [], diagnostics: [] });
  assert.deepEqual(await returnOf({ view: { kind: "available" }, syncFailure: true }),
    { path: "/billing?notice=confirming", syncs: ["first"], calls: [], diagnostics: [["Could not read the subscription after checkout"]] });
});

it("shows a notice only for a known value and never re-reads Polar without a checkout return", async () => {
  const noticeOf = async (view: View, notice?: string) => {
    const f = loadPage({ view, query: notice ? { notice } : {} });
    const props = (await f.page()).props.children[1].props as { notice: string | null };
    assert.deepEqual(f.syncs, []);
    return props.notice;
  };
  assert.equal(await noticeOf({ kind: "available" }), null);
  assert.equal(await noticeOf({ kind: "available" }, "confirming"), "confirming");
  assert.equal(await noticeOf({ kind: "subscribed", plan: "pro", state: "renews", date: null }, "confirming"), null);
  assert.equal(await noticeOf({ kind: "available" }, "unavailable"), "unavailable");
  assert.equal(await noticeOf({ kind: "available" }, "other"), null);
});
