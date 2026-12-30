import { createPolarCore } from "@polar-sh/sdk/2026-10";
import { listDisputes } from "@polar-sh/sdk/2026-10/services/disputes";
import { listOrders } from "@polar-sh/sdk/2026-10/services/orders";
import { listPayments } from "@polar-sh/sdk/2026-10/services/payments";
import { listRefunds } from "@polar-sh/sdk/2026-10/services/refunds";
import { listSubscriptions } from "@polar-sh/sdk/2026-10/services/subscriptions";
import { z } from "zod";

export const PAGE_SIZE = 100;
export const REQUEST_LIMIT = 80;
const memberLimits = { pages: 40, rows: 2_000, strict: false };
const organizationLimits = { pages: REQUEST_LIMIT, rows: REQUEST_LIMIT * PAGE_SIZE, strict: true };
const READ_TIMEOUT_MS = 5_000;

export type EvidenceTransport = (request: Request) => Promise<Response>;

export class InvalidBillingEvidence extends Error {
  constructor() {
    super("Billing evidence did not reconcile.");
  }
}

export const evidenceId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const cents = z.number().int().min(0).max(2_147_483_647);
const usd = z.string().transform(currency => currency.toLowerCase()).pipe(z.literal("usd"));
const timestamp = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const interval = z.enum(["month", "year"]);
const object = z.object({
  id: evidenceId,
  created_at: timestamp,
  modified_at: timestamp.nullable(),
});
const customer = z.object({
  id: evidenceId,
  external_id: evidenceId,
  organization_id: evidenceId,
  deleted_at: z.null(),
});
const product = z.object({
  id: evidenceId,
  organization_id: evidenceId,
  is_recurring: z.literal(true),
  recurring_interval: interval,
  recurring_interval_count: z.literal(1),
});
const subscriptionPlan = object.extend({
  customer_id: evidenceId,
  product_id: evidenceId,
  recurring_interval: interval,
  recurring_interval_count: z.literal(1),
  currency: usd,
  seats: z.null().optional().transform(() => null),
  units: z.null(),
});
const subscription = subscriptionPlan.extend({
  customer,
  product,
  amount: cents,
  status: z.enum(["incomplete", "incomplete_expired", "trialing", "active", "past_due", "canceled", "unpaid", "paused", "trial_ended"]),
  current_period_start: timestamp,
  current_period_end: timestamp,
  started_at: timestamp.nullable(),
  ended_at: timestamp.nullable(),
  cancel_at_period_end: z.boolean(),
  meters: z.array(z.never()).max(0),
  prices: z.tuple([z.object({
    id: evidenceId,
    product_id: evidenceId,
    amount_type: z.literal("fixed"),
    source: z.literal("catalog"),
    price_currency: usd,
    price_amount: cents,
    recurring_interval: interval.optional(),
  })]),
});
const order = object.extend({
  customer_id: evidenceId,
  customer,
  product_id: evidenceId,
  product,
  subscription_id: evidenceId,
  subscription: subscriptionPlan,
  currency: usd,
  paid: z.boolean(),
  status: z.enum(["draft", "pending", "paid", "refunded", "partially_refunded", "void"]),
  billing_reason: z.enum(["subscription_create", "subscription_cycle", "subscription_update"]),
  seats: z.null().optional().transform(() => null),
  units: z.null(),
  subtotal_amount: cents,
  discount_amount: cents,
  net_amount: cents,
  tax_amount: cents,
  total_amount: cents,
  applied_balance_amount: z.literal(0),
  due_amount: cents,
  refunded_amount: cents,
  refunded_tax_amount: cents,
  items: z.array(z.object({
    id: evidenceId,
    amount: cents,
    tax_amount: cents,
    proration: z.boolean(),
    product_price_id: evidenceId,
    start_timestamp: timestamp.nullable(),
    end_timestamp: timestamp.nullable(),
  })).max(1),
});
const payment = object.extend({
  organization_id: evidenceId,
  order_id: evidenceId,
  status: z.enum(["pending", "succeeded", "failed"]),
  amount: cents,
  currency: usd,
});
const refund = payment.extend({
  customer_id: evidenceId,
  subscription_id: evidenceId,
  status: z.enum(["pending", "succeeded", "failed", "canceled"]),
  tax_amount: cents,
  dispute: z.null(),
});
const dispute = z.object({ id: evidenceId, order_id: evidenceId, organization_id: evidenceId });
const pageSchema = z.object({
  items: z.array(z.unknown()).max(PAGE_SIZE),
  pagination: z.object({
    max_page: z.number().int().min(0),
    total_count: z.number().int().min(0),
  }),
});

type PageQuery = { page: number; limit: number };
type Identified = { id: string };
export type EvidenceSubscription = z.output<typeof subscription>;
export type EvidenceOrder = z.output<typeof order>;
export type EvidencePayment = z.output<typeof payment>;
export type EvidenceRefund = z.output<typeof refund>;

function validated<Shape extends z.ZodType>(schema: Shape, input: unknown): z.output<Shape> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new InvalidBillingEvidence();
  return parsed.data;
}

class EvidencePages {
  private pages = 0;
  private rows = 0;

  constructor(private readonly signal: AbortSignal, private readonly limits = memberLimits) {}

  async read<Item extends Identified>(load: (query: PageQuery) => Promise<unknown>, shape: z.ZodType<Item>): Promise<Item[]> {
    let expected = { max_page: 1, total_count: 0 };
    const data = new Map<string, Item>();
    for (let page = 1; page <= Math.max(1, expected.max_page); page++) {
      this.signal.throwIfAborted();
      if (++this.pages > this.limits.pages) throw new InvalidBillingEvidence();
      const { items, pagination } = validated(pageSchema, await load({ page, limit: PAGE_SIZE }));
      if (page === 1) expected = pagination;
      if (pagination.max_page !== expected.max_page || pagination.total_count !== expected.total_count
        || (items.length === 0) !== (expected.total_count === 0)
        || (expected.max_page === 0 && expected.total_count !== 0)
        || (expected.total_count === 0 && expected.max_page > 1)
        || expected.max_page > this.limits.pages || expected.total_count > this.limits.rows
        || (this.rows += items.length) > this.limits.rows) throw new InvalidBillingEvidence();
      if (this.limits.strict && expected.total_count > 0
        && (expected.max_page !== Math.ceil(expected.total_count / PAGE_SIZE)
          || items.length !== Math.min(PAGE_SIZE, expected.total_count - (page - 1) * PAGE_SIZE))) {
        throw new InvalidBillingEvidence();
      }

      for (const raw of items) {
        const item = validated(shape, raw);
        const previous = data.get(item.id);
        if (previous && (this.limits.strict || JSON.stringify(previous) !== JSON.stringify(item))) {
          throw new InvalidBillingEvidence();
        }
        data.set(item.id, item);
      }
    }
    this.signal.throwIfAborted();
    if (data.size !== expected.total_count) throw new InvalidBillingEvidence();
    return [...data.values()].sort((left, right) => left.id < right.id ? -1 : left.id === right.id ? 0 : 1);
  }
}

function customerFor(rows: (EvidenceSubscription | EvidenceOrder)[], userId: string, organizationId: string): string | undefined {
  let customerId: string | undefined;
  for (const row of rows) {
    if (row.customer.external_id !== userId || row.customer.organization_id !== organizationId
      || row.customer_id !== row.customer.id || (customerId !== undefined && customerId !== row.customer_id)) {
      throw new InvalidBillingEvidence();
    }
    customerId = row.customer_id;
  }
  return customerId;
}

function evidenceClient(organizationId: string, transport: EvidenceTransport, signal: AbortSignal) {
  const sdk = createPolarCore({ baseUrl: "https://billing-evidence.invalid", accessToken: "synthetic", organizationId });
  sdk.sendRequest = async ([url, init]) => {
    signal.throwIfAborted();
    const response = await transport(new Request(url, { ...init, signal }));
    signal.throwIfAborted();
    if (!response.ok) throw new Error("Billing evidence source was unavailable.");
    return response;
  };
  return sdk;
}

export async function readOrganizationPages(organizationId: string, transport: EvidenceTransport, signal: AbortSignal) {
  const sdk = evidenceClient(organizationId, transport, signal);
  const pages = new EvidencePages(signal, organizationLimits);
  const account = { organization_id: organizationId };
  const subscriptions = await pages.read(page => listSubscriptions(sdk)({ ...account, ...page }), subscription);
  const orders = await pages.read(page => listOrders(sdk)({ ...account, ...page }), order);
  const payments = await pages.read(page => listPayments(sdk)({ ...account, ...page }), payment);
  const refunds = await pages.read(page => listRefunds(sdk)({ ...account, ...page }), refund);
  const disputes = await pages.read(page => listDisputes(sdk)({ ...account, ...page }), dispute);
  return { subscriptions, orders, payments, refunds, disputes };
}

async function loadEvidence(organizationId: string, userId: string, transport: EvidenceTransport, signal: AbortSignal) {
  const sdk = evidenceClient(organizationId, transport, signal);
  const pages = new EvidencePages(signal);
  const account = { organization_id: organizationId, external_customer_id: userId };
  const subscriptions = await pages.read(page => listSubscriptions(sdk)({ ...account, ...page }), subscription);
  const orders = await pages.read(page => listOrders(sdk)({ ...account, ...page }), order);
  const customer_id = customerFor([...subscriptions, ...orders], userId, organizationId);
  const payments = customer_id
    ? await pages.read(page => listPayments(sdk)({ organization_id: organizationId, customer_id, ...page }), payment)
    : [];
  const refunds = await pages.read(page => listRefunds(sdk)({ ...account, customer_id, ...page }), refund);
  for (let offset = 0; offset < orders.length; offset += PAGE_SIZE) {
    const order_id = orders.slice(offset, offset + PAGE_SIZE).map(row => row.id);
    const disputed = await pages.read(page => listDisputes(sdk)({ organization_id: organizationId, order_id, ...page }), dispute);
    if (disputed.length > 0) throw new InvalidBillingEvidence();
  }
  return { subscriptions, orders, payments, refunds };
}

export type PolarEvidence = Awaited<ReturnType<typeof loadEvidence>>;

export async function readPolarEvidence(organizationId: string, userId: string, transport: EvidenceTransport): Promise<PolarEvidence> {
  const controller = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const expiration = new Promise<never>((_, reject) => {
    deadline = setTimeout(() => {
      const error = new Error("Billing evidence source exceeded its time limit.");
      controller.abort(error);
      reject(error);
    }, READ_TIMEOUT_MS);
  });
  try {
    return await Promise.race([loadEvidence(organizationId, userId, transport, controller.signal), expiration]);
  } finally {
    clearTimeout(deadline);
  }
}
