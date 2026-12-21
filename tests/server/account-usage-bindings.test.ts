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

function loadPage(options: { userId?: string; authFailure?: boolean; headerFailure?: boolean; snapshotFailure?: boolean; view?: View; viewFailure?: boolean; syncFailure?: boolean; query?: Record<string, string>; restricted?: boolean }) {
  const calls: string[] = [], diagnostics: unknown[] = [], syncs: string[] = [];
  const billingQueries: unknown[][] = [];
  const imports: Record<string, unknown> = {
    "@/fsd/features/reset-usage/index.server": { resetUsage: async () => assert.fail("render must not reset usage") },
    "@/fsd/pages/account-usage": { AccountUsagePage: () => null },
    "@/fsd/pages/billing": { BillingPage: () => null }, "@/fsd/widgets/app-header": { AppHeader: () => null },
    "@/fsd/features/subscription/index.server": { getPro: async () => undefined, getMax: async () => undefined, manageSubscription: async () => undefined },
    "@/fsd/shared/routes/billing": billingRoutes,
    "next/navigation": { redirect: (path: string) => { throw new Redirected(path); } },
    "@/server/billing/api.server": {
      billingView: async (...args: unknown[]): Promise<View> => {
        billingQueries.push(args);
        if (options.viewFailure) throw new Error("private payment diagnostics");
        return options.view ?? { kind: "closed" };
      },
      syncUserSubscription: async (userId: string) => { syncs.push(userId); if (options.syncFailure) throw new Error("Polar details"); return true; },
    },
    "@/server/auth/guard": {
      requireAccount: async () => {
        if (options.authFailure) throw new Error("Login redirect");
        return { userId: options.userId ?? "first", restricted: options.restricted ?? false };
      },
      requireUser: async () => {
        if (options.authFailure) throw new Error("Login redirect");
        if (options.restricted) throw new Redirected("/settings/account");
        return { userId: options.userId ?? "first" };
      },
    },
    "@/fsd/widgets/app-header/index.server": { loadHeaderUser: async () => { if (options.headerFailure) throw new Error("Header unavailable"); return { login: "fixture", plan: "pro" }; } },
    "@/server/usage/api.server": { accountUsage: async (userId: string): Promise<AccountUsageSnapshot> => {
      calls.push(userId); if (options.snapshotFailure) throw new Error("Private storage details");
      return { plan: "free", passes: [], resetVersion: 0, usage: {
        kind: "limited", percent: userId === "first" ? 95 : 25,
        resetAt: userId === "first" ? "2026-12-12T11:00:00.000Z" : "2026-12-12T12:00:00.000Z",
      } };
    } },
  };
  type PageResult = Promise<ReactElement<{ children: ReactElement[] }>>;
  const globals = { console: { error: (...args: unknown[]) => diagnostics.push(args) } };
  type BillingProps = { searchParams: Promise<Record<string, string>> };
  return {
    usagePage() {
      const usage = loadModule<{ default: () => PageResult }>("src/app/(app)/settings/usage/page.tsx", imports, globals);
      return usage.default();
    },
    billingPage() {
      const billing = loadModule<{ default: (props: BillingProps) => PageResult }>("src/app/(app)/billing/page.tsx", imports, globals);
      return billing.default({ searchParams: Promise.resolve(options.query ?? {}) });
    },
    calls, diagnostics, syncs, billingQueries,
  };
}

it("Usage binds the current session and uses one snapshot for the header, plan and percentage", async () => {
  for (const [userId, percent, resetAt] of [
    ["first", 95, "2026-12-12T11:00:00.000Z"],
    ["second", 25, "2026-12-12T12:00:00.000Z"],
  ] as const) {
    const f = loadPage({ userId }); const children = (await f.usagePage()).props.children;
    assert.deepEqual(f.calls, [userId]);
    assert.equal((children[0].props as { plan: string }).plan, "free");
    assert.equal((children[0].props as { settingsTab: string }).settingsTab, "usage");
    const props = children[1].props as AccountUsageSnapshot;
    assert.equal(props.plan, "free");
    assert.ok(props.usage.kind === "limited");
    assert.equal(props.usage.percent, percent);
    assert.equal(props.usage.resetAt, resetAt);
  }
});

it("snapshot failure preserves the loaded plan and shows unavailable without swallowing auth or header failure", async () => {
  const f = loadPage({ snapshotFailure: true }); const children = (await f.usagePage()).props.children;
  const props = children[1].props as AccountUsageSnapshot;
  assert.equal(props.plan, "pro"); assert.equal(props.usage.kind, "unavailable");
  assert.deepEqual(f.diagnostics, [["Could not read account usage"]]);
  for (const [options, expected] of [[{ authFailure: true }, /Login redirect/], [{ headerFailure: true }, /Header unavailable/]] as const) {
    const guarded = loadPage(options);
    await assert.rejects(guarded.usagePage, expected);
    assert.deepEqual(guarded.calls, []);
    assert.deepEqual(guarded.diagnostics, []);
  }
});

it("Billing uses the signed-in plan for its header and matrix without reading usage", async () => {
  const f = loadPage({ snapshotFailure: true });
  const [header, matrix] = (await f.billingPage()).props.children;
  assert.equal((header.props as { settingsTab: string }).settingsTab, "billing");
  assert.equal((header.props as { plan: string }).plan, "pro");
  assert.equal((matrix.props as { plan: string }).plan, "pro");
  assert.ok(!("usage" in (matrix.props as object)));
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.diagnostics, []);
  const guarded = loadPage({ authFailure: true, query: { checkout_id: "anything" } });
  await assert.rejects(guarded.billingPage, /Login redirect/);
  assert.deepEqual(guarded.syncs, []);
});

it("re-reads Polar once on the way back from checkout, then leaves the return query behind", async () => {
  const returnOf = async (options: Parameters<typeof loadPage>[0]) => {
    const f = loadPage({ ...options, query: { checkout_id: "anything", customer_session_token: "polar_cst_secret" } });
    const path = await f.billingPage().then(() => null, (error: unknown) => (error instanceof Redirected ? error.path : Promise.reject(error)));
    return { path, syncs: f.syncs, calls: f.calls, diagnostics: f.diagnostics };
  };
  assert.deepEqual(await returnOf({ view: { kind: "available" } }), { path: "/billing?notice=confirming", syncs: ["first"], calls: [], diagnostics: [] });
  assert.deepEqual(await returnOf({ view: { kind: "subscribed", plan: "pro", state: "renews", date: null } }),
    { path: "/billing", syncs: ["first"], calls: [], diagnostics: [] });
  assert.deepEqual(await returnOf({ view: { kind: "closed" } }), { path: "/billing", syncs: ["first"], calls: [], diagnostics: [] });
  assert.deepEqual(await returnOf({ view: { kind: "available" }, syncFailure: true }),
    { path: "/billing?notice=confirming", syncs: ["first"], calls: [], diagnostics: [["Could not read the subscription after checkout"]] });
  assert.deepEqual(await returnOf({ viewFailure: true }),
    { path: "/billing", syncs: ["first"], calls: [], diagnostics: [["Could not read the subscription"]] });
});

it("shows a notice only for a known value and never re-reads Polar without a checkout return", async () => {
  const noticeOf = async (view: View, notice?: string) => {
    const f = loadPage({ view, query: notice ? { notice } : {} });
    const props = (await f.billingPage()).props.children[1].props as { notice: string | null; billing: View };
    assert.deepEqual(props.billing, view);
    assert.deepEqual(f.syncs, []);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.diagnostics, []);
    return props.notice;
  };
  assert.equal(await noticeOf({ kind: "available" }), null);
  assert.equal(await noticeOf({ kind: "available" }, "confirming"), "confirming");
  assert.equal(await noticeOf({ kind: "subscribed", plan: "pro", state: "renews", date: null }, "confirming"), null);
  assert.equal(await noticeOf({ kind: "available" }, "unavailable"), "unavailable");
  assert.equal(await noticeOf({ kind: "available" }, "other"), null);
});

it("renders a restricted member's contract view without syncing a forged checkout return or reading activity", async () => {
  const view = { kind: "subscribed", plan: "pro", state: "renews", date: null } as const;
  const returned = loadPage({
    restricted: true, query: { checkout_id: "untrusted", customer_session_token: "synthetic-session", notice: "confirming" }, view,
  });
  await assert.rejects(returned.billingPage, (error: unknown) => error instanceof Redirected && error.path === "/billing");
  assert.deepEqual(returned.billingQueries, []);
  assert.deepEqual(returned.calls, []);
  assert.deepEqual(returned.syncs, []);
  assert.deepEqual(returned.diagnostics, []);

  const clean = loadPage({ restricted: true, view });
  const [header, page] = (await clean.billingPage()).props.children;
  assert.equal((header.props as { restricted: boolean }).restricted, true);
  const billing = page.props as { restricted: boolean; billing: View; notice: string | null };
  assert.equal(billing.restricted, true);
  assert.deepEqual(JSON.parse(JSON.stringify(billing.billing)), view);
  assert.equal(billing.notice, null);
  assert.deepEqual(clean.billingQueries, [["first", true]]);
  assert.deepEqual(clean.calls, []);
  assert.deepEqual(clean.syncs, []);
});

it("keeps the restricted Plan reachable when its subscription is unavailable", async () => {
  const f = loadPage({ restricted: true, viewFailure: true });
  const props = (await f.billingPage()).props.children[1].props as { notice: string; billing: View };
  assert.deepEqual(JSON.parse(JSON.stringify(props.billing)), { kind: "closed" });
  assert.equal(props.notice, "unavailable");
  assert.deepEqual(f.diagnostics, [["Could not read the subscription"]]);
  assert.deepEqual(f.syncs, []);
});

it("redirects a restricted member from Usage before reading account data", async () => {
  const f = loadPage({ restricted: true, headerFailure: true });
  await assert.rejects(f.usagePage, (error: unknown) => error instanceof Redirected && error.path === "/settings/account");
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.billingQueries, []);
  assert.deepEqual(f.syncs, []);
  assert.deepEqual(f.diagnostics, []);
});

it("passes the verified session version separately from a usage reset selection and skips redemption on auth failure", async () => {
  const selection = { passId: "00000000-0000-4000-8000-000000000000", plan: "free", percent: 20,
    resetAt: "2026-12-12T11:00:00.000Z", resetVersion: 2 } as const;
  const db = {};
  const calls: unknown[][] = [];
  const paths: string[] = [];
  let denied = false;
  const { resetUsage } = loadModule<typeof import("../../src/fsd/features/reset-usage/api/reset-usage.server")>(
    "src/fsd/features/reset-usage/api/reset-usage.server.ts", {
      "next/cache": { revalidatePath: (path: string) => paths.push(path) },
      "@/server/auth/guard": { requireUser: async () => {
        if (denied) throw new Redirected("/settings/account");
        return { userId: "signed-in", webSessionVersion: 7 };
      } },
      "@/server/db": { prisma: db },
      "@/server/usage/api": { redeemUsageReset: async (...args: unknown[]) => { calls.push(args); return "redeemed"; } },
    });
  assert.equal((await resetUsage(selection)).success, true);
  assert.deepEqual(calls, [[db, "signed-in", 7, selection]]);
  assert.deepEqual(paths, ["/settings/usage"]);
  denied = true;
  await assert.rejects(resetUsage(selection), (error: unknown) => error instanceof Redirected && error.path === "/settings/account");
  assert.deepEqual(calls, [[db, "signed-in", 7, selection]]);
  assert.deepEqual(paths, ["/settings/usage"]);
});
