import assert from "node:assert/strict";
import { it } from "node:test";
import type { ReactElement } from "react";
import type { AccountUsageSnapshot } from "../../src/server/usage/account-usage-query";
import * as billingRoutes from "@/fsd/shared/routes/billing";
import { loadModule } from "./fixtures/load-module";

type View = { kind: "closed" | "available" | "manual" } | { kind: "subscribed"; plan: "pro"; state: "renews"; date: null };

function loadPage(options: { userId?: string; authFailure?: boolean; headerFailure?: boolean; snapshotFailure?: boolean; view?: View; syncFailure?: boolean; query?: Record<string, string> }) {
  const calls: string[] = [], diagnostics: unknown[] = [], syncs: string[] = [];
  const imports: Record<string, unknown> = {
    "@/fsd/features/reset-usage/index.server": { resetUsage: async () => assert.fail("render must not reset usage") },
    "@/fsd/pages/account-usage": { AccountUsagePage: () => null },
    "@/fsd/pages/billing": { BillingPage: () => null }, "@/fsd/widgets/app-header": { AppHeader: () => null },
    "@/fsd/features/subscription/index.server": { getPro: async () => undefined, getMax: async () => undefined, manageSubscription: async () => undefined },
    "@/fsd/shared/routes/billing": billingRoutes,
    "@/server/billing/api.server": {
      billingView: async (): Promise<View> => options.view ?? { kind: "closed" },
      syncUserSubscription: async (userId: string) => { syncs.push(userId); if (options.syncFailure) throw new Error("Polar details"); return true; },
    },
    "@/server/auth/guard": { requireUser: async () => { if (options.authFailure) throw new Error("Login redirect"); return { userId: options.userId ?? "first" }; } },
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
    calls, diagnostics, syncs,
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

it("re-reads Polar once on the way back from checkout and never trusts the checkout id", async () => {
  const noticeOf = async (options: Parameters<typeof loadPage>[0]) => {
    const f = loadPage(options);
    const props = (await f.billingPage()).props.children[1].props as { notice: string | null; billing: View };
    return { notice: props.notice, kind: props.billing.kind, syncs: f.syncs, diagnostics: f.diagnostics };
  };
  assert.deepEqual(await noticeOf({ view: { kind: "available" } }), { notice: null, kind: "available", syncs: [], diagnostics: [] });
  assert.deepEqual(await noticeOf({ view: { kind: "available" }, query: { checkout_id: "anything" } }),
    { notice: "confirming", kind: "available", syncs: ["first"], diagnostics: [] });
  assert.deepEqual(await noticeOf({ view: { kind: "subscribed", plan: "pro", state: "renews", date: null }, query: { checkout_id: "anything" } }),
    { notice: null, kind: "subscribed", syncs: ["first"], diagnostics: [] });
  assert.deepEqual(await noticeOf({ view: { kind: "available" }, query: { checkout_id: "anything" }, syncFailure: true }),
    { notice: "confirming", kind: "available", syncs: ["first"], diagnostics: [["Could not read the subscription after checkout"]] });
  assert.equal((await noticeOf({ view: { kind: "available" }, query: { notice: "unavailable" } })).notice, "unavailable");
  assert.equal((await noticeOf({ view: { kind: "available" }, query: { notice: "other" } })).notice, null);
});
