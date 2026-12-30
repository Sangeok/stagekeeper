import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { Prisma } from "../../../src/generated/prisma/client";
import { billingMetricsIn } from "../../../src/server/admin/billing-metrics";
import { serveAdmin } from "../../../src/server/admin/handler";
import { memberBilling } from "../../../src/server/admin/member-billing";
import { usageAnalyticsIn } from "../../../src/server/admin/usage-analytics";
import { storeSyntheticBillingShadowIn } from "../../../src/server/admin/billing-shadow-store";
import { compareSyntheticBilling, observeBillingShadowIn } from "../../../src/server/billing/reconciliation-shadow";
import type { Sources } from "../../../src/server/billing/reconciliation-facts";
import type { ReconcileScope } from "../../../src/server/billing/reconciliation-scope";
import { connections } from "./support";

const instant = (value: string) => new Date(value);
const afterHours = (time: Date, hours: number) => new Date(time.getTime() + hours * 3_600_000);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const members = ["members.list", "members.read", "members.billing"];
const billing = ["billing.metrics"];
const month = { from: "2014-02-01", until: "2014-02-11" };
const asOf = instant("2014-02-11T03:00:00.000Z");
const observed = instant("2014-02-11T01:00:00.000Z");
const january = instant("2014-01-04T00:00:00.000Z");
const periodEnd = instant("2014-03-01T00:00:00.000Z");

async function fixture(t: TestContext, permissions = billing) {
  const pool = connections(1);
  const [db] = pool.all;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const operatorId = randomInt(700_000_000, 800_000_000);
  const session = randomBytes(32).toString("base64url");
  const userIds: string[] = [];
  const requestIds: string[] = [];
  const originalEnv = process.env;
  const origin = "http://127.0.0.1:54738";
  process.env = {
    ...originalEnv, VERCEL_ENV: undefined, ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin,
    ADMIN_VERIFY_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
  };
  delete process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER;
  t.after(async () => {
    process.env = originalEnv;
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: requestIds } } });
      await db.adminNonce.deleteMany({ where: { id: { in: requestIds } } });
      await db.adminOperator.deleteMany({ where: { githubId: operatorId } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await pool.disconnect();
    }
  });
  const now = new Date();
  await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions } });
  await db.adminSession.create({
    data: { digest: hash(session), operatorId, verified: true, touchedAt: now, expiresAt: afterHours(now, 1) },
  });

  function request(operation: string, input: unknown, token = session, signedOrigin = origin) {
    const path = "/api/admin/v1/" + operation;
    const time = String(Date.now());
    const nonce = randomUUID();
    const body = JSON.stringify(input);
    requestIds.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", "local", signedOrigin, "POST", path, time, nonce, hash(token), hash(body),
    ].join("\n")), privateKey).toString("base64url");
    return new Request(origin + path, { method: "POST", body, headers: {
      host: new URL(origin).host, "x-admin-time": time, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": token,
    } });
  }

  async function user(createdAt = january, githubId = -randomInt(1, 2_000_000_000)) {
    const account = await db.user.create({ data: { createdAt, githubId, login: randomUUID() } });
    userIds.push(account.id);
    return account;
  }

  function snapshot(userId: string, observedAt = observed) {
    return db.billingSnapshot.create({ data: { userId, observedAt, digest: hash(randomUUID()) } });
  }

  async function contract(userId: string, options: Partial<Omit<Prisma.BillingAgreementUncheckedCreateInput, "userId" | "key">> = {}) {
    const providerRef = randomUUID();
    const agreement = await db.billingAgreement.create({ data: {
      userId, key: hash("subscription:" + providerRef), plan: "pro", interval: "month", amountCents: 1200,
      status: "active", startedAt: january, periodEnd, cancelAtPeriodEnd: false, ...options,
    } });
    return { ...agreement, providerRef };
  }

  function movement(agreement: { key: string; plan: string; interval: string }, options: Partial<Omit<Prisma.BillingMovementUncheckedCreateInput, "agreementKey">> = {}) {
    return db.billingMovement.create({ data: {
      key: hash(randomUUID()), orderKey: hash(randomUUID()), agreementKey: agreement.key,
      kind: "paid", at: january, plan: agreement.plan, interval: agreement.interval, amountCents: 1200, taxCents: 0,
      ...options,
    } });
  }

  function apply(userId: string, agreement: { plan: string; providerRef: string; status: string; interval: string; periodEnd: Date; cancelAtPeriodEnd: boolean }) {
    return db.subscription.create({ data: {
      userId, plan: agreement.plan, source: "polar", polarSubscriptionId: agreement.providerRef, polarStatus: agreement.status,
      billingInterval: agreement.interval, currentPeriodEnd: agreement.periodEnd, cancelAtPeriodEnd: agreement.cancelAtPeriodEnd, syncedAt: observed,
      note: randomUUID(),
    } });
  }

  const read = async (period = month, then = asOf) => {
    const result = await db.$transaction(tx => billingMetricsIn(tx, period, billing, then), { isolationLevel: "RepeatableRead" });
    assert.equal(result.status, 200);
    assert(result.data);
    return result.data;
  };

  const detail = async (memberRef: string, page = 1, then = asOf) => {
    const result = await db.$transaction(tx => memberBilling(tx, memberRef, page, then), { isolationLevel: "RepeatableRead" });
    assert(result);
    return result;
  };

  return { db, operatorId, session, user, snapshot, contract, movement, apply, read, detail, request, send: (req: Request) => serveAdmin(req, db) };
}

async function closed(response: Response, expected: number) {
  assert.equal(response.status, expected);
  assert.equal(await response.text(), "");
}

const syntheticTarget = { organizationId: "stagekeeper-synthetic", environment: "sandbox" } as const;
const products = [
  { ...syntheticTarget, id: "pro-month", interval: "month" },
  { ...syntheticTarget, id: "pro-year", interval: "year" },
  { ...syntheticTarget, id: "max-month", interval: "month" },
  { ...syntheticTarget, id: "max-year", interval: "year" },
] as const;
const day = 86_400_000;
const kst = 32_400_000;
const date = (time: number) => new Date(time + kst).toISOString().slice(0, 10);
const expectedMetrics = {
  payments: 5, payers: 4, paidCents: 20900, paidTaxCents: 1900, refunds: 2, refundedCents: 880, refundedTaxCents: 80,
  mrrCents: 7000, arrCents: 84000, eligible: 5, converted: 2, observing: 3, startingAccounts: 2, retainedAccounts: 1,
};

async function comparisonFixture(t: TestContext) {
  const f = await fixture(t, [...billing, "analytics.read"]);
  process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER = "1";
  process.env.STAGEKEEPER_BILLING_SHADOW = "compare";
  const asOf = Date.now() - 60_000;
  const until = Math.floor((asOf + kst) / day) * day - kst + day;
  const from = until - 11 * day;
  const range = { from: date(from), until: date(until) };
  const roster = await Promise.all([1, 1, -4, -4, 1, 1, 1, 8, 8, 8].map(async offset => {
    const joinedAt = from + offset * day;
    const account = await f.user(new Date(joinedAt));
    await f.snapshot(account.id, new Date(asOf));
    return { id: account.id, customerId: "customer-" + account.id, joinedAt };
  }));
  const rows: { [K in keyof Sources]: Array<Sources[K][number]> } = {
    subscription: [], order: [], payment: [], refund: [], dispute: [],
  };
  const prices = [[1100, 100], [2200, 200], [5900, 500], [10600, 1000]];
  for (const [index, [amountCents, taxCents]] of prices.entries()) {
    const member = roster[index];
    const start = member.joinedAt + 1000;
    const endedAt = index === 1 || index === 3 ? asOf - day : undefined;
    const status = endedAt ? "canceled" : "active";
    const agreement = await f.contract(member.id, {
      startedAt: new Date(start), endedAt: endedAt ? new Date(endedAt) : null, status, amountCents,
      periodEnd: new Date(until + day),
    });
    const subscription = {
      id: agreement.key, memberId: member.id, customerId: member.customerId, status,
      productId: "pro-month", priceId: "price-" + index, interval: "month" as const, currency: "usd",
      amountCents: BigInt(amountCents), taxCents: BigInt(taxCents),
      occurredAt: start, effectiveFrom: start, effectiveUntil: endedAt,
    };
    rows.subscription.push(subscription);
    const charges = index === 0 ? [from + 2 * day, from + 4 * day]
      : index === 1 ? [from + 3 * day] : [from - day, from + 3 * day];
    for (const at of charges) {
      const paid = await f.movement(agreement, { at: new Date(at), amountCents, taxCents });
      const refunded = index === 2 && at >= from;
      const order = {
        ...subscription, id: paid.orderKey, subscriptionId: subscription.id, itemCount: 1,
        occurredAt: at - 1, status: refunded ? "partially_refunded" : "paid",
        refundedCents: BigInt(refunded ? 880 : 0), refundedTaxCents: BigInt(refunded ? 80 : 0),
      };
      const payment = { ...order, id: paid.key, orderId: order.id, status: "succeeded", occurredAt: at };
      rows.order.push(order);
      rows.payment.push(payment);
      if (refunded) {
        for (const gross of [330, 550]) {
          const refund = await f.movement(agreement, {
            at: new Date(at + gross), orderKey: order.id, kind: "refunded", amountCents: gross, taxCents: gross / 11,
          });
          rows.refund.push({
            ...payment, id: refund.key, paymentId: payment.id, amountCents: BigInt(gross),
            taxCents: BigInt(gross / 11), occurredAt: at + gross,
          });
        }
      }
    }
  }
  const expected = structuredClone(rows);
  function capture(at: number, candidate: Sources = rows, reference: Sources = expected) {
    const position = (scope: ReconcileScope, cursor: number) => ({ scope, cursor, next: null, asOf: at });
    return compareSyntheticBilling({
      from, until, asOf: at, products, members: roster, deadline: at + 70_000, clock: () => at,
      wait: () => assert.fail("unexpected retry"),
      product: id => ({ status: 200, data: products.find(product => product.id === id)! }),
      page: (scope, cursor) => ({ status: 200, data: { ...position(scope, cursor), rows: candidate[scope.source] } }),
      independent: (scope, cursor) => ({
        status: 200, data: { ...position(scope, cursor), expectedRows: reference[scope.source] },
      }),
    });
  }
  const save = (input: ReturnType<typeof capture>["capture"]) =>
    f.db.$transaction(tx => storeSyntheticBillingShadowIn(tx, input), { isolationLevel: "Serializable" });
  const read = async (screen: "billing" | "dashboard" = "billing") => {
    const body = { ...range, billingVersion: 2, ...(screen === "dashboard" && { compare: "previous" }) };
    const result = await f.send(f.request("metrics/" + screen, body));
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    return result.json();
  };
  return { ...f, asOf, range, roster, rows, expected, capture, save, shadow: read };
}

it("keeps the signed v1 responses independent of explicit, authorized comparison requests", async t => {
  const f = await fixture(t, [...billing, "analytics.read"]);
  const query = { ...month, billingVersion: 2 };
  const dashboard = { ...query, compare: "previous" };
  const send = (body: unknown, screen = "billing") => f.send(f.request("metrics/" + screen, body));
  for (const mode of [undefined, "compare ", "Compare"]) {
    if (mode) process.env.STAGEKEEPER_BILLING_SHADOW = mode;
    else delete process.env.STAGEKEEPER_BILLING_SHADOW;
    await closed(await send(query), 400);
    await closed(await send(dashboard, "dashboard"), 400);
    assert.equal((await (await send(month)).json()).version, 1);
  }
  process.env.STAGEKEEPER_BILLING_SHADOW = "compare";
  process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER = "1";
  for (const input of [
    { ...query, billingVersion: "2" }, { ...query, billingVersion: 1 }, { ...query, organizationId: "org" },
    { ...query, from: query.until }, { ...query, from: "2013-01-01" }, { ...query, compare: "none" },
  ]) await closed(await send(input), 400);
  await closed(await send(query, "dashboard"), 400);
  await closed(await send({ ...dashboard, compare: "year" }, "dashboard"), 400);
  const first = f.request("metrics/billing", query);
  const response = await f.send(first.clone());
  assert.equal(response.status, 200);
  const publication = await response.json();
  assert.deepEqual(Object.keys(publication).sort(), ["asOf", "from", "metrics", "timezone", "until", "version"]);
  assert.equal(Object.keys(publication.metrics).length, 14);
  assert.deepEqual(publication.metrics.paidCents, { state: "unknown", reason: "incomplete", value: null, verifiedAt: null });
  await closed(await f.send(first), 403);
  await closed(await f.send(f.request("metrics/billing", query, "")), 401);
  for (const permissions of [billing, ["analytics.read"]]) {
    await f.db.adminOperator.update({ where: { githubId: f.operatorId }, data: { permissions } });
    await closed(await send(dashboard, "dashboard"), 403);
  }
  await closed(await send(query), 403);
  const legacy = await (await send({ ...month, compare: "none" }, "dashboard")).json();
  assert.equal(legacy.version, 1);
  assert.equal(legacy.data.billing, undefined);
  assert.equal(await f.db.billingShadowScope.count(), 0);
});

it("reconciles independent source pages into PostgreSQL and compares the same period through both signed endpoints", async t => {
  const f = await comparisonFixture(t);
  const { capture, report } = f.capture(f.asOf);
  assert.equal(report.status, "verified");
  assert.equal(report.evidence.length, 5);
  assert.deepEqual(report.calls, { product: 4, page: 5, independent: 5, detail: 0 });
  await f.save(capture);
  const legacy = await (await f.send(f.request("metrics/billing", f.range))).json();
  const current = await f.shadow();
  const dashboard = await f.shadow("dashboard");
  assert.equal(legacy.version, 1);
  assert.equal(legacy.state, "ready");
  assert.equal(current.version, 2);
  assert.equal(current.timezone, "Asia/Seoul");
  assert.equal(current.from, legacy.from);
  assert.equal(current.until, legacy.until);
  const { current: recurring, period, conversion, continuity } = legacy.data;
  const values = {
    ...period, ...conversion, ...continuity, arrCents: recurring.arrCents, mrrCents: Math.round(recurring.arrCents / 12),
  };
  for (const [metric, value] of Object.entries(expectedMetrics)) {
    assert.equal(values[metric], value, metric);
    assert.deepEqual(current.metrics[metric], {
      state: "ready", verifiedAt: new Date(f.asOf).toISOString(), value, reason: null,
    }, metric);
  }
  assert.deepEqual(Object.keys(current.metrics).sort(), Object.keys(expectedMetrics).sort());
  const { eligible, converted, observing } = current.metrics;
  assert.deepEqual(dashboard.metrics, { eligible, converted, observing });
  assert.equal(await f.db.billingShadowSource.count(), 5);
  assert.equal(await f.db.billingShadowPublication.count(), 14);
  assert.equal(await f.db.billingShadowMember.count(), 10);
  const observation = await f.db.$transaction(tx => observeBillingShadowIn(tx, f.asOf + 1));
  assert.equal(observation?.status, "verified");
  assert.equal(observation?.freshness, "fresh");
  process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER = "0";
  assert.equal((await f.shadow()).metrics.paidCents.state, "unknown");
  process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER = "1";
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = "1";
  const applied = await f.db.user.update({ where: { id: f.roster[0].id }, data: { githubId: 1 } });
  assert.equal(applied.githubId, 1);
  assert.equal((await f.shadow()).metrics.paidCents.state, "unknown");
  await f.db.user.delete({ where: { id: f.roster[0].id } });
  assert.equal(await f.db.billingShadowScope.count(), 0);
  assert.equal((await f.shadow()).metrics.paidCents.state, "unknown");
});

it("holds the previous generation on missing evidence and never publishes an incomplete initial result", async t => {
  const f = await comparisonFixture(t);
  const omitted = { ...f.rows, payment: f.rows.payment.slice(1) };
  const failure = f.capture(f.asOf, omitted);
  assert.equal(failure.report.status, "failed");
  assert.deepEqual(failure.report.evidence, []);
  await f.save(failure.capture);
  assert.equal((await f.shadow()).metrics.payments.state, "unknown");
  assert.equal(await f.db.billingShadowSource.count(), 0);
  const valid = f.capture(f.asOf + 1).capture;
  await f.save(valid);
  const mixed = f.capture(f.asOf + 2).capture;
  mixed.evidence[0].generation++;
  await f.save(mixed);
  const withheld = await f.shadow();
  assert.deepEqual(withheld.metrics.paidCents, {
    state: "withheld", value: 20900, reason: "incomplete", verifiedAt: new Date(valid.asOf).toISOString(),
  });
  assert.equal(await f.db.billingShadowSource.count(), 5);
  const partial = { ...f.rows, refund: f.rows.refund.slice(0, 1) };
  const run = f.capture(f.asOf + 3, partial, structuredClone(partial));
  assert.equal(run.report.status, "withheld");
  await f.save(run.capture);
  const corrected = await f.shadow();
  assert.equal(corrected.metrics.paidCents.state, "ready");
  assert.equal(corrected.metrics.paidCents.verifiedAt, new Date(run.capture.asOf).toISOString());
  assert.deepEqual(corrected.metrics.refundedCents, {
    state: "withheld", value: 880, reason: "incomplete", verifiedAt: new Date(valid.asOf).toISOString(),
  });
  await assert.rejects(f.save(valid), /billing comparison scope changed/);
  const newMember = await f.user(new Date(f.asOf));
  assert.equal((await f.shadow()).metrics.paidCents.state, "unknown");
  f.roster.push({ id: newMember.id, joinedAt: f.asOf, customerId: "new-member" });
  await f.save(f.capture(f.asOf + 4).capture);
  const rebuilt = await f.shadow();
  assert.equal(rebuilt.metrics.observing.value, 4);
  assert.equal(rebuilt.metrics.paidCents.state, "ready");
  assert.equal(await f.db.billingShadowSource.count(), 5);
});

it("separates signed billing permissions, validates purpose, records audit and blocks revoked and unaudited reads", async t => {
  const { db, operatorId, session, request, send, user } = await fixture(t);
  const account = await user();
  const period = request("metrics/billing", month);
  await closed(await send(request("metrics/billing", month, session, "http://127.0.0.1:54739")), 403);
  await closed(await send(request("metrics/billing", month, "")), 401);
  for (const invalid of [
    { ...month, memberRef: account.id }, { ...month, currency: "USD" }, { ...month, asOf },
    { from: "2014-02-30", until: "2014-03-01" }, { from: "2014-02-01", until: "2014-05-03" },
    { from: "2999-02-01", until: "2999-02-02" },
  ]) await closed(await send(request("metrics/billing", invalid)), 400);
  assert.equal((await send(period.clone())).status, 200);
  await closed(await send(period), 403);
  await closed(await send(request("metrics/analytics", month)), 403);

  const query = { memberRef: account.id, reasonCode: "refund_support", page: 1 };
  await closed(await send(request("members/billing", query)), 403);
  for (const allowed of members) {
    await db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions: members.filter(value => value !== allowed) } });
    await closed(await send(request("members/billing", query)), 403);
  }
  await db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions: members } });
  await closed(await send(request("metrics/billing", month)), 403);
  await closed(await send(request("members/detail", { memberRef: account.id, tab: "billing" })), 400);
  for (const invalid of [
    { ...query, reasonCode: "execution_support" }, { ...query, reasonCode: "free input" }, { ...query, account: account.id },
    { ...query, page: 0 }, { ...query, page: 1.5 }, { ...query, page: 1_000_001 }, { ...query, page: undefined },
    { ...query, memberRef: "../other" },
  ]) await closed(await send(request("members/billing", invalid)), 400);

  const missing = request("members/billing", { ...query, memberRef: "missing-" + randomUUID() });
  const missingId = missing.headers.get("x-admin-nonce")!;
  await closed(await send(missing), 404);
  const failure = request("members/billing", query);
  const failureId = failure.headers.get("x-admin-nonce")!;
  const failAudit = db.$extends({ query: { adminAccessLog: { create() { throw new Error("fixture audit failure"); } } } });
  await closed(await serveAdmin(failure.clone(), failAudit as unknown as typeof db), 503);
  assert.equal(await db.adminNonce.count({ where: { id: failureId } }), 0);
  assert.equal(await db.adminAccessLog.count({ where: { requestId: failureId } }), 0);
  const opened = await send(failure);
  assert.equal(opened.status, 200);
  assert.equal(opened.headers.get("cache-control"), "private, no-store");
  assert.equal((await opened.json()).memberRef, account.id);
  const audits = await db.adminAccessLog.findMany({ where: { requestId: { in: [failureId, missingId] } } });
  assert.deepEqual(audits.map(({ subject, reason, status, action }) => ({ subject, reason, status, action })).sort((a, b) => a.status - b.status), [
    { subject: account.id, reason: "refund_support", status: 200, action: "members/billing" },
    { subject: null, reason: "refund_support", status: 404, action: "members/billing" },
  ]);
  await db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions: billing } });
  await closed(await send(request("members/billing", query)), 403);
  await db.adminOperator.update({ where: { githubId: operatorId }, data: { active: false } });
  await closed(await send(request("metrics/billing", month)), 401);
});

it("withholds metrics and denies member billing unless the configured and actual database are both approved", async t => {
  const { db, request, send, user } = await fixture(t, [...billing, ...members]);
  const account = await user();
  const query = { memberRef: account.id, reasonCode: "payment_support", page: 1 };
  const originalUrl = process.env.DATABASE_URL!;
  const otherApproved = new URL(originalUrl);
  otherApproved.pathname = otherApproved.pathname === "/stagekeeper_test_ci" ? "/stagekeeper_test_suite" : "/stagekeeper_test_ci";
  for (const url of [
    "postgresql://example.invalid/stagekeeper_test_suite",
    "postgresql://127.0.0.1/stagekeeper_test_other",
    "postgresql://127.0.0.1/stagekeeper_test_suite?sslmode=disable",
    "postgresql://127.0.0.1/stagekeeper_test_suite#fragment",
    otherApproved.href,
  ]) {
    process.env.DATABASE_URL = url;
    const response = await send(request("metrics/billing", month));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual({ state: result.state, coverage: result.coverage, data: result.data }, { state: "withheld", coverage: null, data: null });
    await closed(await send(request("members/billing", query)), 403);
  }
  process.env.DATABASE_URL = originalUrl;
  const before = await db.billingSnapshot.count({ where: { userId: account.id } });
  assert.equal((await send(request("members/billing", query))).status, 200);
  assert.equal(await db.billingSnapshot.count({ where: { userId: account.id } }), before);
});

it("reconciles monthly and annual charges with rights, plan rows, Seoul dates, taxes, and refunds", async t => {
  const { db, operatorId, user, snapshot, contract, movement, apply, read, detail } = await fixture(t);
  const manual = await user();
  const monthly = await user();
  const annual = await user();
  const excluded = await user(january, randomInt(801_000_000, 850_000_000));
  await user(january, operatorId);
  await user(afterHours(asOf, 1));
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = String(excluded.githubId);
  await db.subscription.create({ data: { userId: manual.id, plan: "pro", source: "manual" } });
  for (const account of [manual, monthly, annual]) await snapshot(account.id);

  const pro = await contract(monthly.id, { cancelAtPeriodEnd: true });
  const max = await contract(annual.id, { plan: "max", interval: "year", amountCents: 12000 });
  await apply(monthly.id, pro);
  await apply(annual.id, max);
  const firstDay = instant("2014-01-31T15:00:00.000Z");
  await movement(pro, { at: afterHours(firstDay, -1) });
  const proPaid = await movement(pro, { at: firstDay });
  await movement(max, { at: afterHours(firstDay, 24), amountCents: 12000 });
  const proRefund = await movement(pro, { at: afterHours(firstDay, 48), kind: "refunded", amountCents: 500, orderKey: proPaid.orderKey });
  await movement(pro, { at: firstDay, kind: "failed", orderKey: proPaid.orderKey });
  await movement(pro, { at: firstDay, kind: "pending", amountCents: 0 });
  await movement(pro, { at: firstDay, kind: "refund_pending", amountCents: 100, orderKey: proPaid.orderKey });
  await movement(pro, { at: firstDay, kind: "refund_failed", amountCents: 100, orderKey: proPaid.orderKey });

  const response = await read();
  assert.equal(response.state, "ready");
  assert.deepEqual(response.coverage, { accounts: 3, covered: 3, stale: 0, oldestAt: observed, latestAt: observed });
  const data = response.data!;
  assert.equal(data.currency, "USD");
  assert.deepEqual(data.current, {
    free: 0, pro: 2, max: 1, manualPaidPlans: 1, paidAccounts: 2, paidContracts: 2, monthly: 1, yearly: 1, arrCents: 26400,
    cancelScheduled: 1, pastDue: 0, trials: 0, duplicates: 0, mismatched: 0,
  });
  assert.equal(data.current.arrCents / 12, 2200);
  assert.deepEqual(data.period, {
    payments: 2, refunds: 1, failed: 1, pending: 1, refundPending: 1, refundFailed: 1, payers: 2,
    paidCents: 13200, refundedCents: 500, paidTaxCents: 0, refundedTaxCents: 0,
  });
  assert.equal(data.period.paidCents - data.period.refundedCents, 12700);
  assert.deepEqual(data.daily, Array.from({ length: 10 }, (_, i) => ({
    day: "2014-02-" + String(i + 1).padStart(2, "0"),
    payments: i < 2 ? 1 : 0, refunds: i === 2 ? 1 : 0,
    paidCents: i === 0 ? 1200 : i === 1 ? 12000 : 0, refundedCents: i === 2 ? 500 : 0,
  })));
  assert.deepEqual(data.plans, [
    { plan: "pro", paidCents: 1200, refundedCents: 500, contracts: 1, arrCents: 14400 },
    { plan: "max", paidCents: 12000, refundedCents: 0, contracts: 1, arrCents: 12000 },
  ]);
  assert.deepEqual(data.conversion, { eligible: 0, converted: 0, observing: 0 });
  assert.deepEqual(data.continuity, { startingContracts: 1, endedContracts: 0, startingAccounts: 1, retainedAccounts: 1 });
  const userDetail = await detail(monthly.id);
  assert.deepEqual(userDetail.issues, ["cancel_scheduled"]);
  assert.deepEqual(userDetail.entries.filter(entry => entry.kind === "paid").map(entry => entry.amountCents), [1200, 1200]);
  assert.equal(userDetail.agreements[0].hasPayment, true);
  assert.equal((await detail(manual.id)).access.source, "manual");

  await db.billingMovement.update({ where: { key: proPaid.key }, data: { taxCents: 90 } });
  await db.billingMovement.update({ where: { key: proRefund.key }, data: { taxCents: 38 } });
  const refundOnly = (await read({ from: "2014-02-03", until: "2014-02-04" })).data!;
  assert.equal(refundOnly.period.paidCents - refundOnly.period.refundedCents, -500);
  assert.equal(refundOnly.period.paidTaxCents - refundOnly.period.refundedTaxCents, -38);
  assert.equal(refundOnly.period.payers, 0);
  assert.equal(refundOnly.current.arrCents, 26400);

  await db.user.delete({ where: { id: monthly.id } });
  const retained = await read();
  assert.equal(retained.coverage?.accounts, 2);
  assert.equal(retained.data?.period.paidCents, 12000);
  assert.equal(retained.data?.period.refundedCents, 0);
  assert.equal(retained.data?.current.arrCents, 12000);
  assert.equal(await db.billingMovement.count({ where: { agreementKey: pro.key } }), 0);
});

it("distinguishes uncovered, stale, contradictory, and genuinely empty billing evidence", async t => {
  const { db, user, snapshot, contract, movement, apply, read, detail } = await fixture(t);
  const empty = await read();
  assert.deepEqual(empty.coverage, { accounts: 0, covered: 0, stale: 0, oldestAt: null, latestAt: null });
  assert.equal(empty.state, "empty");
  assert.equal(empty.data?.period.paidCents, 0);

  const missing = await user();
  const future = await user();
  const preSignup = await user();
  const stale = await user();
  const exactly36 = await user();
  const badTime = await user();
  const badStart = await user();
  const badEnd = await user();
  const paidAfterEnd = await user();
  const paidBeforeSignup = await user();
  const staleAt = new Date(afterHours(asOf, -36).getTime() - 1);
  await snapshot(future.id, afterHours(asOf, 1));
  await snapshot(preSignup.id, afterHours(january, -1));
  await snapshot(stale.id, staleAt);
  await snapshot(exactly36.id, afterHours(asOf, -36));
  await snapshot(badTime.id);
  await snapshot(badStart.id);
  await snapshot(badEnd.id);
  await snapshot(paidAfterEnd.id);
  await snapshot(paidBeforeSignup.id);
  const staleContract = await contract(stale.id);
  const badTimeContract = await contract(badTime.id);
  const badStartContract = await contract(badStart.id, { startedAt: null });
  const badEndContract = await contract(badEnd.id, { status: "canceled" });
  await movement(staleContract);
  await movement(badStartContract);
  await movement(badEndContract);
  const ended = await contract(paidAfterEnd.id, { status: "canceled", endedAt: january });
  await movement(ended, { at: afterHours(january, 1) });
  const later = await contract(paidBeforeSignup.id);
  await movement(later, { at: afterHours(january, -1) });
  await movement(badTimeContract, { at: afterHours(observed, 0.5) });
  await apply(badEnd.id, badEndContract);

  const partial = await read();
  assert.equal(partial.state, "withheld");
  assert.equal(partial.data, null);
  assert.deepEqual(partial.coverage, { accounts: 10, covered: 2, stale: 1, oldestAt: staleAt, latestAt: afterHours(asOf, -36) });
  for (const account of [missing, future, preSignup, badTime, badStart, badEnd, paidAfterEnd, paidBeforeSignup]) {
    const result = await detail(account.id, 1_000_000);
    assert.deepEqual(result.coverage, { state: "missing", observedAt: null });
    assert.deepEqual([result.agreementTotal, result.total, result.page, result.issues, result.agreements, result.entries], [0, 0, 1, [], [], []]);
  }
  assert.equal((await detail(badEnd.id)).access.status, "canceled");
  assert.deepEqual((await detail(stale.id)).coverage, { state: "stale", observedAt: staleAt });
  assert.equal((await detail(stale.id)).entries.length, 1);
  assert.equal((await detail(exactly36.id)).coverage.state, "fresh");

  await db.user.deleteMany({ where: { id: { in: [missing.id, future.id, preSignup.id, badTime.id, badStart.id, badEnd.id, paidAfterEnd.id, paidBeforeSignup.id] } } });
  const onlyStale = await read();
  assert.equal(onlyStale.state, "withheld");
  assert.equal(onlyStale.coverage?.covered, 2);
  await db.billingSnapshot.update({ where: { userId: stale.id }, data: { observedAt: observed } });
  const noPeriodMovements = await read();
  assert.equal(noPeriodMovements.state, "empty");
  assert.equal(noPeriodMovements.data?.current.paidAccounts, 1);
  assert.equal(noPeriodMovements.data?.current.arrCents, 14400);
  await movement(staleContract, { kind: "pending", at: instant("2014-02-03T00:00:00.000Z"), amountCents: 0 });
  const zeroPending = await read();
  assert.equal(zeroPending.state, "ready");
  assert.equal(zeroPending.data?.period.pending, 1);
  assert.equal(zeroPending.data?.period.paidCents, 0);
});

it("uses the analytics signup denominator and observes the inclusive signup and exclusive 168-hour payment boundaries", async t => {
  const { db, user, snapshot, contract, movement, read } = await fixture(t);
  const signup = instant("2014-01-31T15:00:00.000Z");
  const exactWindow = afterHours(asOf, -168);
  const early = await user(signup);
  const exact = await user(exactWindow);
  const observing = await user(new Date(exactWindow.getTime() + 1));
  const lastEligible = await user(afterHours(signup, 24));
  const failedOnly = await user(afterHours(signup, 48));
  for (const account of [early, exact, observing, lastEligible, failedOnly]) await snapshot(account.id, asOf);

  const canceled = await contract(early.id, { startedAt: signup, status: "canceled", endedAt: afterHours(signup, 72) });
  const initial = await movement(canceled, { at: signup });
  await movement(canceled, { at: afterHours(signup, 24), kind: "refunded", amountCents: 1200, orderKey: initial.orderKey });
  const exactOutside = await contract(exact.id, { startedAt: exact.createdAt });
  await movement(exactOutside, { at: asOf });
  const stillObserved = await contract(observing.id, { startedAt: observing.createdAt });
  await movement(stillObserved, { at: observing.createdAt });
  const lastMoment = await contract(lastEligible.id, { startedAt: lastEligible.createdAt });
  const maturity = afterHours(lastEligible.createdAt, 168);
  await movement(lastMoment, { at: new Date(maturity.getTime() - 1) });
  await movement(lastMoment, { at: maturity });
  const failure = await contract(failedOnly.id, { status: "trialing", startedAt: null });
  await movement(failure, { at: failedOnly.createdAt, kind: "failed" });
  await movement(failure, { at: failedOnly.createdAt, kind: "pending", amountCents: 0 });

  const period = { from: month.from, until: "2014-02-12" };
  const conversion = (await read(period)).data!;
  const analytics = await db.$transaction(tx => usageAnalyticsIn(tx, period, ["analytics.read"], asOf));
  assert.equal(analytics.data?.data?.activation.eligible, 4);
  assert.deepEqual(conversion.conversion, { eligible: analytics.data?.data?.activation.eligible, converted: 2, observing: 1 });
  assert.equal(conversion.period.payments, 5);
  assert.equal(conversion.period.payers, 4);
  assert.equal(conversion.period.refunds, 1);
  assert.equal(conversion.current.trials, 1);
  assert.equal(conversion.daily.at(-1)?.payments, 1);
});

it("counts contractual endings and retained owners across historic midnight and the current asOf boundary", async t => {
  const { user, snapshot, contract, movement, read } = await fixture(t);
  const from = instant("2014-01-31T15:00:00.000Z");
  const until = instant("2014-02-09T15:00:00.000Z");
  const switched = await user();
  const endsAtMidnight = await user();
  const startsAtMidnight = await user();
  const startsNow = await user();
  const endsNow = await user();
  const paysAtStart = await user();
  for (const account of [switched, endsAtMidnight, startsAtMidnight, startsNow, endsNow, paysAtStart]) await snapshot(account.id, asOf);
  const endings = [
    [switched, from],
    [switched, afterHours(from, 24)],
    [endsAtMidnight, until],
    [startsAtMidnight, afterHours(from, 48)],
    [startsNow, afterHours(from, 72)],
    [endsNow, asOf],
  ] as const;
  for (const [account, endedAt] of endings) {
    const past = await contract(account.id, { status: "canceled", endedAt });
    await movement(past);
  }
  const first = await contract(paysAtStart.id);
  await movement(first, { at: from });
  const successorStarts = [[switched, afterHours(from, 36)], [startsAtMidnight, until], [startsNow, asOf]] as const;
  for (const [account, startedAt] of successorStarts) {
    const successor = await contract(account.id, { startedAt, status: "paused", cancelAtPeriodEnd: true });
    await movement(successor, { at: startedAt });
  }

  const historic = (await read({ from: month.from, until: "2014-02-10" })).data!;
  assert.deepEqual(historic.continuity, { startingContracts: 6, endedContracts: 4, startingAccounts: 5, retainedAccounts: 3 });
  assert.equal(historic.period.payments, 2);
  const throughToday = (await read({ from: month.from, until: "2014-02-12" })).data!;
  assert.deepEqual(throughToday.continuity, { startingContracts: 6, endedContracts: 6, startingAccounts: 5, retainedAccounts: 3 });
  assert.equal(throughToday.period.payments, 4);
  assert.equal(throughToday.current.paidAccounts, 4);
  assert.equal(throughToday.current.cancelScheduled, 3);
});

it("shares the highest Polar candidate and issues across metrics and a bounded member history without disclosing ledger identifiers", async t => {
  const { db, user, snapshot, contract, movement, apply, read, detail } = await fixture(t);
  const member = await user();
  const legacy = await user();
  await snapshot(member.id);
  await snapshot(legacy.id);
  const best = await contract(member.id, { plan: "max" });
  const tied = await contract(member.id, { plan: "max", interval: "year" });
  const lower = await contract(member.id, { plan: "max", periodEnd: afterHours(periodEnd, -24) });
  const retry = await contract(member.id, { status: "past_due", periodEnd: afterHours(periodEnd, 24), cancelAtPeriodEnd: true });
  const trial = await contract(member.id, { status: "trialing", startedAt: null, periodEnd: afterHours(periodEnd, 240) });
  for (let i = 0; i < 7; i++) {
    await contract(member.id, { status: "canceled", endedAt: january, periodEnd: afterHours(periodEnd, 48 + i) });
  }
  const former = await contract(legacy.id, { status: "canceled", endedAt: january });
  await apply(legacy.id, { ...former, plan: "free" });
  const applied = await apply(member.id, tied);
  const payment = await movement(retry, { amountCents: 1200, plan: "max", interval: "year" });
  await movement(best, { amountCents: 100 });
  const attempts = await Promise.all(Array.from({ length: 21 }, (_, index) => movement(retry, {
    kind: "failed", at: instant("2014-02-01T01:00:00.000Z"), amountCents: index + 1,
  })));
  attempts.sort((a, b) => a.key.localeCompare(b.key));

  const firstPage = await detail(member.id);
  assert.deepEqual(firstPage.issues, ["duplicate", "past_due", "cancel_scheduled"]);
  assert.deepEqual(firstPage.access, {
    plan: "max", source: "polar", status: "active", interval: "year", periodEnd, cancelAtPeriodEnd: false, syncedAt: observed,
  });
  assert.equal(firstPage.agreementTotal, 12);
  assert.equal(firstPage.agreements.length, 10);
  assert.equal(firstPage.agreements[0].status, "past_due");
  assert.equal(firstPage.agreements[0].hasPayment, true);
  assert.equal(firstPage.agreements[4].status, trial.status);
  assert.deepEqual(firstPage.entries.map(entry => entry.amountCents), attempts.slice(0, 20).map(entry => entry.amountCents));
  assert.equal(firstPage.entries.every(entry => entry.taxCents === 0), true);
  const lastPage = await detail(member.id, 1_000_000);
  assert.deepEqual([lastPage.page, lastPage.pageSize, lastPage.total], [2, 20, 23]);
  assert.equal(lastPage.entries[0].amountCents, attempts.at(-1)?.amountCents);
  const paidEntry = lastPage.entries.find(entry => entry.amountCents === payment.amountCents);
  assert.deepEqual(paidEntry, { at: january.toISOString(), plan: "max", interval: "year", kind: "paid", amountCents: 1200, taxCents: 0 });
  assert.deepEqual((await detail(legacy.id)).issues, []);
  const rendered = JSON.stringify(lastPage);
  for (const forbidden of [member.login, String(member.githubId), applied.id, applied.note!, tied.key, tied.providerRef, payment.key, payment.orderKey]) {
    assert.equal(rendered.includes(forbidden), false);
  }
  assert.deepEqual(Object.keys(firstPage).sort(), ["access", "agreementTotal", "agreements", "asOf", "coverage", "entries", "issues", "memberRef", "page", "pageSize", "total", "version"]);
  assert.deepEqual(Object.keys(firstPage.agreements[0]).sort(), ["amountCents", "cancelAtPeriodEnd", "endedAt", "hasPayment", "interval", "periodEnd", "plan", "startedAt", "status"]);
  assert.deepEqual(Object.keys(firstPage.entries[0]).sort(), ["amountCents", "at", "interval", "kind", "plan", "taxCents"]);
  const current = (await read()).data?.current;
  assert.equal(current?.duplicates, 1);
  assert.equal(current?.mismatched, 0);
  assert.equal(current?.paidAccounts, 1);
  assert.equal(current?.paidContracts, 2);

  await db.subscription.update({ where: { id: applied.id }, data: { polarSubscriptionId: lower.providerRef } });
  assert.equal((await detail(member.id)).issues.includes("mismatch"), true);
  assert.equal((await read()).data?.current.mismatched, 1);
  await db.subscription.update({ where: { id: applied.id }, data: { polarSubscriptionId: null, polarStatus: "invalid", billingInterval: "week", syncedAt: afterHours(asOf, 1) } });
  const incompleteAccess = await detail(member.id);
  assert.equal(incompleteAccess.issues.includes("mismatch"), true);
  assert.deepEqual([incompleteAccess.access.status, incompleteAccess.access.interval, incompleteAccess.access.syncedAt], [null, null, null]);
});
