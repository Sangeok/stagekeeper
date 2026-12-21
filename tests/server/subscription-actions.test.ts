import assert from "node:assert/strict";
import { it } from "node:test";
import { redirect } from "next/navigation";
import * as routes from "@/fsd/shared/routes/billing";
import { loadModule } from "./fixtures/load-module";

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

type Redirect = { ok: true; url: string } | { ok: false; code: "closed" | "manual" | "unavailable" };

function actions(result: Redirect, forwardedFor: string | null = "203.0.113.7, 10.0.0.1", restricted = false) {
  const calls: unknown[] = [];
  const loaded = loadModule<typeof import("@/fsd/features/subscription/index.server")>("src/fsd/features/subscription/api/subscription-actions.server.ts", {
    "next/navigation": { redirect },
    "next/headers": { headers: async () => new Headers(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}) },
    "@/fsd/shared/routes/billing": routes,
    "@/server/auth/guard": {
      requireUser: async () => { if (restricted) redirect("/settings/account"); return { userId: "viewer" }; },
      requireAccount: async () => ({ userId: "viewer", restricted }),
    },
    "@/server/billing/api.server": {
      startCheckout: async (input: unknown) => { calls.push(["checkout", input]); return result; },
      openPortal: async (userId: string) => { calls.push(["portal", userId]); return result; },
    },
  });
  return { calls, ...loaded };
}

const redirectsTo = (path: string) => (error: unknown) => typeof error === "object" && error !== null && "digest" in error
  && typeof error.digest === "string" && error.digest.includes(`;${path};`);

it("starts checkout for the signed-in user and the chosen plan with the caller's address", async () => {
  const pro = actions({ ok: true, url: "https://sandbox.polar.sh/checkout/abc" });
  await assert.rejects(pro.getPro(), redirectsTo("https://sandbox.polar.sh/checkout/abc"));
  assert.deepEqual(plain(pro.calls), [["checkout", { userId: "viewer", plan: "pro", ip: "203.0.113.7" }]]);
  const max = actions({ ok: true, url: "https://sandbox.polar.sh/checkout/def" }, null);
  await assert.rejects(max.getMax(), redirectsTo("https://sandbox.polar.sh/checkout/def"));
  assert.deepEqual(plain(max.calls), [["checkout", { userId: "viewer", plan: "max", ip: null }]]);
});

it("opens the portal for the signed-in user only", async () => {
  const fixture = actions({ ok: true, url: "https://sandbox.polar.sh/portal/xyz" });
  await assert.rejects(fixture.manageSubscription(), redirectsTo("https://sandbox.polar.sh/portal/xyz"));
  assert.deepEqual(plain(fixture.calls), [["portal", "viewer"]]);
});

it("keeps the account management action reachable and blocks forged restricted checkout actions", async () => {
  const fixture = actions({ ok: true, url: "https://sandbox.polar.sh/portal/xyz" }, null, true);
  await assert.rejects(fixture.getPro(), redirectsTo("/settings/account"));
  await assert.rejects(fixture.getMax(), redirectsTo("/settings/account"));
  assert.deepEqual(fixture.calls, []);
  await assert.rejects(fixture.manageSubscription(), redirectsTo("https://sandbox.polar.sh/portal/xyz"));
  assert.deepEqual(plain(fixture.calls), [["portal", "viewer"]]);
});

it("returns to the Plan page, with a notice only when Polar could not be reached", async () => {
  await assert.rejects(actions({ ok: false, code: "unavailable" }).getPro(), redirectsTo("/billing?notice=unavailable"));
  await assert.rejects(actions({ ok: false, code: "closed" }).getPro(), redirectsTo("/billing"));
  await assert.rejects(actions({ ok: false, code: "manual" }).manageSubscription(), redirectsTo("/billing"));
});
