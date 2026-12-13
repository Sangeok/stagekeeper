import "server-only";
import { prisma } from "@/server/db";
import { changeUserPlan } from "@/server/projects/api";
import { siteUrl } from "@/server/public-url";
import { readBillingSetup, type BillingConfig, type PaidPlan } from "./config";
import type { BillingRedirect, BillingView } from "./contracts";
import { createPolarGateway, PolarUnavailable, type PolarGateway } from "./polar";
import { syncSubscription, type SyncResult } from "./sync";
import { billingViewOf } from "./view";
import { grantFirstPaymentPasses } from "./first-payment";
import { processPolarWebhook, purgeWebhookDeliveries, type WebhookOutcome } from "./webhook";

const BILLING_RETURN_PATH = "/billing";
const RECONCILE_BATCH = 200;
const RECONCILE_BUDGET_MS = 120_000;
const FACTS = { plan: true, source: true, polarStatus: true, currentPeriodEnd: true, cancelAtPeriodEnd: true } as const;

type Billing = { config: BillingConfig; gateway: PolarGateway };
let cached: { key: string; billing: Billing } | null = null;

function billing(): Billing | null {
  const setup = readBillingSetup(process.env);
  if (!setup.open) {
    if (setup.partial) console.warn("billing configuration is incomplete; checkout stays closed");
    return null;
  }
  const key = JSON.stringify(setup.config);
  if (cached?.key !== key) cached = { key, billing: { config: setup.config, gateway: createPolarGateway(setup.config) } };
  return cached.billing;
}

function sync(active: Billing, userId: string): Promise<SyncResult> {
  return syncSubscription({
    gateway: active.gateway, config: active.config,
    readSource: async (id) => (await prisma.subscription.findUnique({ where: { userId: id }, select: { source: true } }))?.source ?? null,
    changePlan: (input) => changeUserPlan(prisma, input),
  }, userId, new Date()).then((result) => {
    if (result.paidCount > 1) console.warn("billing: more than one paid subscription", { userId, paidCount: result.paidCount });
    return result;
  });
}

async function viewFor(open: boolean, userId: string): Promise<BillingView> {
  return billingViewOf(open, await prisma.subscription.findUnique({ where: { userId }, select: FACTS }));
}

const billingUrl = (suffix = ""): string => new URL(BILLING_RETURN_PATH + suffix, siteUrl()).toString();

export function checkoutOpenedOn(): string | null {
  const setup = readBillingSetup(process.env);
  return setup.open ? setup.config.openedOn : null;
}

export function billingView(userId: string): Promise<BillingView> {
  return viewFor(billing() !== null, userId);
}

export async function syncUserSubscription(userId: string): Promise<boolean> {
  const active = billing();
  if (!active) return false;
  await sync(active, userId);
  await grantFirstPaymentPasses(prisma, active.gateway, userId);
  return true;
}

export async function startCheckout(input: { userId: string; plan: PaidPlan; ip: string | null }): Promise<BillingRedirect> {
  const active = billing();
  if (!active) return { ok: false, code: "closed" };
  try {
    await sync(active, input.userId);
    const view = await viewFor(true, input.userId);
    if (view.kind === "manual") return { ok: false, code: "manual" };
    if (view.kind === "subscribed") {
      return { ok: true, url: await active.gateway.createPortalSession({ userId: input.userId, returnUrl: billingUrl() }) };
    }
    const products = active.config.products[input.plan];
    return { ok: true, url: await active.gateway.createCheckout({
      userId: input.userId, productIds: [products.month, products.year], ip: input.ip,
      successUrl: billingUrl("?checkout_id={CHECKOUT_ID}"), returnUrl: billingUrl(),
    }) };
  } catch (error) {
    if (!(error instanceof PolarUnavailable)) console.error("billing: checkout failed");
    return { ok: false, code: "unavailable" };
  }
}

export async function openPortal(userId: string): Promise<BillingRedirect> {
  const active = billing();
  if (!active) return { ok: false, code: "closed" };
  try {
    return { ok: true, url: await active.gateway.createPortalSession({ userId, returnUrl: billingUrl() }) };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}

export async function handlePolarWebhook(input: { body: string; headers: Record<string, string> }): Promise<WebhookOutcome | "closed"> {
  const active = billing();
  if (!active) return "closed";
  return processPolarWebhook({ db: prisma, gateway: active.gateway, sync: syncUserSubscription }, { ...input, now: new Date() });
}

export async function endPolarCustomer(userId: string): Promise<void> {
  const row = await prisma.subscription.findUnique({ where: { userId }, select: { source: true, polarSubscriptionId: true } });
  if (!row || (row.source !== "polar" && row.polarSubscriptionId === null)) return;
  const active = billing();
  if (!active) throw new PolarUnavailable("customer deletion");
  await active.gateway.deleteCustomer(userId);
}

export async function reconcilePolarSubscriptions(): Promise<{ checked: number; failed: number; purged: number } | null> {
  const active = billing();
  if (!active) return null;
  const started = Date.now();
  const rows = await prisma.subscription.findMany({
    where: { source: "polar" }, orderBy: [{ syncedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }], take: RECONCILE_BATCH, select: { userId: true },
  });
  let checked = 0, failed = 0;
  for (const row of rows) {
    if (Date.now() - started > RECONCILE_BUDGET_MS) break;
    try { await syncUserSubscription(row.userId); checked += 1; } catch { failed += 1; }
  }
  return { checked, failed, purged: await purgeWebhookDeliveries(prisma, new Date()) };
}
