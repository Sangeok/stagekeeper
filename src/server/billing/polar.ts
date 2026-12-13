import { createPolarCore, errors, webhooks } from "@polar-sh/sdk/2026-10";
import { createCheckouts } from "@polar-sh/sdk/2026-10/services/checkouts";
import { createCustomerSessions } from "@polar-sh/sdk/2026-10/services/customer_sessions";
import { deleteExternalCustomers } from "@polar-sh/sdk/2026-10/services/customers";
import { listSubscriptions } from "@polar-sh/sdk/2026-10/services/subscriptions";
import { listOrders } from "@polar-sh/sdk/2026-10/services/orders";
import { z } from "zod";
import { productPlan, type BillingConfig } from "./config";

export type PolarSubscription = {
  id: string;
  status: string;
  productId: string;
  interval: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
};
export type WebhookCheck = { kind: "event"; userId: string | null } | { kind: "unknown" } | { kind: "invalid" };
export type PolarGateway = {
  createCheckout(input: { userId: string; productIds: string[]; successUrl: string; returnUrl: string; ip: string | null }): Promise<string>;
  createPortalSession(input: { userId: string; returnUrl: string }): Promise<string>;
  listSubscriptions(userId: string): Promise<PolarSubscription[]>;
  firstPaidOrderId(userId: string): Promise<string | null>;
  deleteCustomer(userId: string): Promise<void>;
  verifyWebhook(body: string, headers: Record<string, string>): Promise<WebhookCheck>;
};

export class PolarUnavailable extends Error {
  constructor(operation: string) { super(`Polar ${operation} failed.`); this.name = "PolarUnavailable"; }
}

const PAGE_SIZE = 100;
const timestamp = z.string().refine((value) => !Number.isNaN(Date.parse(value)));
const subscriptionShape = z.object({
  id: z.string().min(1),
  status: z.string().min(1),
  product_id: z.string().min(1),
  recurring_interval: z.string().min(1),
  current_period_end: timestamp.nullable(),
  cancel_at_period_end: z.boolean(),
});
const listShape = z.object({ items: z.array(subscriptionShape), pagination: z.object({ max_page: z.number().int() }) });
const eventShape = z.object({ data: z.object({ customer: z.object({ external_id: z.string().min(1).nullable() }) }) });

export function parseSubscriptions(value: unknown): PolarSubscription[] | null {
  const parsed = listShape.safeParse(value);
  if (!parsed.success || parsed.data.pagination.max_page > 1) return null;
  return parsed.data.items.map((item) => ({
    id: item.id, status: item.status, productId: item.product_id, interval: item.recurring_interval,
    currentPeriodEnd: item.current_period_end === null ? null : new Date(item.current_period_end),
    cancelAtPeriodEnd: item.cancel_at_period_end,
  }));
}

export function webhookUserId(event: unknown): string | null {
  const parsed = eventShape.safeParse(event);
  return parsed.success ? parsed.data.data.customer.external_id : null;
}

const paidOrder = z.object({
  id: z.string().min(1),
  status: z.literal("paid"),
  paid: z.literal(true),
  total_amount: z.int().positive(),
  product_id: z.string(),
  subscription_id: z.string().min(1),
  customer: z.object({ external_id: z.string() }),
});

export function qualifyingOrderId(value: unknown, userId: string, config: BillingConfig): string | null {
  const order = paidOrder.safeParse(value);
  if (!order.success || order.data.customer.external_id !== userId) return null;
  return productPlan(config, order.data.product_id) ? order.data.id : null;
}

export function secureUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { return new URL(value).protocol === "https:" ? value : null; } catch { return null; }
}

export function createPolarGateway(config: BillingConfig): PolarGateway {
  const client = createPolarCore({ accessToken: config.accessToken, environment: config.server });
  const checkouts = createCheckouts(client);
  const sessions = createCustomerSessions(client);
  const subscriptions = listSubscriptions(client);
  const orders = listOrders(client);
  const removeCustomer = deleteExternalCustomers(client);
  return {
    async createCheckout(input) {
      let created: { url?: unknown };
      try {
        created = await checkouts({
          products: input.productIds, external_customer_id: input.userId, success_url: input.successUrl, return_url: input.returnUrl,
          ...(input.ip ? { customer_ip_address: input.ip } : {}),
        });
      } catch { throw new PolarUnavailable("checkout"); }
      const url = secureUrl(created.url);
      if (!url) throw new PolarUnavailable("checkout");
      return url;
    },
    async createPortalSession(input) {
      let created: { customer_portal_url?: unknown };
      try { created = await sessions({ external_customer_id: input.userId, return_url: input.returnUrl }); }
      catch { throw new PolarUnavailable("portal session"); }
      const url = secureUrl(created.customer_portal_url);
      if (!url) throw new PolarUnavailable("portal session");
      return url;
    },
    async listSubscriptions(userId) {
      let listed: unknown;
      try { listed = await subscriptions({ external_customer_id: userId, limit: PAGE_SIZE }); }
      catch { throw new PolarUnavailable("subscription list"); }
      const parsed = parseSubscriptions(listed);
      if (!parsed) throw new PolarUnavailable("subscription list");
      return parsed;
    },
    async firstPaidOrderId(userId) {
      const productIds = Object.values(config.products).flatMap(({ month, year }) => [month, year]);
      try {
        for (let page = 1; ; page++) {
          const result = await orders({
            external_customer_id: userId, product_id: productIds, status: "paid",
            sorting: ["created_at"], page, limit: PAGE_SIZE,
          });
          for (const item of result.items) {
            const id = qualifyingOrderId(item, userId, config);
            if (id) return id;
          }
          if (page >= result.pagination.max_page || result.items.length === 0) return null;
        }
      } catch { throw new PolarUnavailable("order list"); }
    },
    async deleteCustomer(userId) {
      try { await removeCustomer(userId, { anonymize: true }); }
      catch (error) {
        if (error instanceof errors.ResourceNotFound) return;
        throw new PolarUnavailable("customer deletion");
      }
    },
    async verifyWebhook(body, headers) {
      try {
        return { kind: "event", userId: webhookUserId(await webhooks.validateEvent(body, headers, config.webhookSecret)) };
      } catch (error) {
        if (error instanceof webhooks.PolarWebhookUnknownTypeError) return { kind: "unknown" };
        return { kind: "invalid" };
      }
    },
  };
}
