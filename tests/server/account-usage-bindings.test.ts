import assert from "node:assert/strict";
import { it } from "node:test";
import type { ReactElement } from "react";
import type { AccountUsageSnapshot } from "../../src/server/usage/account-usage-query";
import * as billingRoutes from "@/fsd/shared/routes/billing";
import { loadModule } from "./fixtures/load-module";

type View = { kind: "closed" | "available" | "manual" } | { kind: "subscribed"; plan: "pro"; state: "renews"; date: null };

function loadPage(options: { userId?: string; authFailure?: boolean; headerFailure?: boolean; snapshotFailure?: boolean; view?: View; viewFailure?: boolean; syncFailure?: boolean; query?: Record<string, string>; restricted?: boolean }) {
  const calls: string[] = [], diagnostics: unknown[] = [], syncs: string[] = [];
  const billingQueries: unknown[][] = [];
  const imports: Record<string, unknown> = {
    "@/fsd/pages/billing": { BillingPage: () => null }, "@/fsd/widgets/app-header": { AppHeader: () => null },
    "@/fsd/features/subscription/index.server": { getPro: async () => undefined, getMax: async () => undefined, manageSubscription: async () => undefined },
    "@/fsd/shared/routes/billing": billingRoutes,
    "@/server/billing/api.server": {
      billingView: async (...args: unknown[]): Promise<View> => {
        billingQueries.push(args);
        if (options.viewFailure) throw new Error("private payment diagnostics");
        return options.view ?? { kind: "closed" };
      },
      syncUserSubscription: async (userId: string) => { syncs.push(userId); if (options.syncFailure) throw new Error("Polar details"); return true; },
    },
    "@/server/auth/guard": { requireAccount: async () => {
      if (options.authFailure) throw new Error("Login redirect");
      return { userId: options.userId ?? "first", restricted: options.restricted ?? false };
    } },
    "@/fsd/widgets/app-header/index.server": { loadHeaderUser: async () => { if (options.headerFailure) throw new Error("Header unavailable"); return { login: "fixture", plan: "pro" }; } },
    "@/server/usage/api.server": { accountUsage: async (userId: string): Promise<AccountUsageSnapshot> => {
      calls.push(userId); if (options.snapshotFailure) throw new Error("Private storage details");
      return { plan: "free", usage: { kind: "limited", percent: userId === "first" ? 95 : 25, resetAt: null } };
    } },
  };
  const exported = loadModule<{ default?: (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactElement<{ children: ReactElement[] }>> }>("src/app/(app)/billing/page.tsx", imports, { console: { error: (...args: unknown[]) => diagnostics.push(args) } });
  const page = exported.default; assert.ok(page);
  return { page: () => page({ searchParams: Promise.resolve(options.query ?? {}) }), calls, diagnostics, syncs, billingQueries };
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

it("re-reads Polar once on the way back from checkout and never trusts the checkout id", async () => {
  const noticeOf = async (options: Parameters<typeof loadPage>[0]) => {
    const f = loadPage(options);
    const props = (await f.page()).props.children[1].props as { notice: string | null; billing: View };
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

it("renders a restricted member's contract view without syncing a forged checkout return or reading activity", async () => {
  const f = loadPage({ restricted: true, query: { checkout_id: "untrusted" }, view: { kind: "subscribed", plan: "pro", state: "renews", date: null } });
  const [header, page] = (await f.page()).props.children;
  assert.equal((header.props as { restricted: boolean }).restricted, true);
  assert.equal((page.props as { restricted: boolean }).restricted, true);
  assert.deepEqual(f.billingQueries, [["first", true]]);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.syncs, []);
});

it("keeps the restricted Plan reachable when its subscription is unavailable", async () => {
  const f = loadPage({ restricted: true, viewFailure: true });
  const props = (await f.page()).props.children[1].props as { notice: string; billing: View };
  assert.deepEqual(JSON.parse(JSON.stringify(props.billing)), { kind: "closed" });
  assert.equal(props.notice, "unavailable");
  assert.deepEqual(f.diagnostics, [["Could not read the subscription"]]);
  assert.deepEqual(f.syncs, []);
});
