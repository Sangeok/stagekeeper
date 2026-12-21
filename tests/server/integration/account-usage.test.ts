import assert from "node:assert/strict";
import { it } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { agentNext } from "../../../src/server/agents/api";
import { createNextDeps } from "../../../src/server/agents/api";
import { grantFirstPaymentPasses } from "../../../src/server/billing/first-payment";
import { grantUsageResets, redeemUsageReset } from "../../../src/server/usage/api";
import { readAccountUsage } from "../../../src/server/usage/account-usage-query";
import { cleanup, connections, fixture, checkpoint, waitForDatabaseLock } from "./support";
import { setTimeout as delay } from "node:timers/promises";

async function templates(db: PrismaClient, projectIds: string[]): Promise<string> {
  const lang = `usage-${randomUUID()}`;
  for (const path of ["agents/pm.md", "agents/feature-scout.md"]) {
    await db.template.create({ data: { lang, path, body: "## step:start\nFixture instruction.\nnext: done\n" } });
  }
  await db.project.updateMany({ where: { id: { in: projectIds } }, data: { language: lang } });
  return lang;
}

for (const plan of ["free", "pro"] as const) {
  it(`serializes ${plan}'s last account slot across tokens and preserves an open run at cap`, async () => {
    const pool = connections(); const [a, b] = pool.all;
    let userId: string | undefined; let lang: string | undefined;
    const locked = checkpoint(), waiting = checkpoint();
    let first: Promise<unknown> | undefined, secondRequest: Promise<unknown> | undefined;
    try {
      const f = await fixture(a, plan === "pro" ? { plan } : {}); userId = f.userId;
      const second = plan === "pro" ? await a.project.create({ data: { slug: randomUUID(), name: "second", repoOwner: f.id, repo: "second", branch: "main", ownerUserId: userId } }) : { id: f.projectId };
      lang = await templates(a, [f.projectId, second.id]);
      const count = plan === "free" ? 19 : 99;
      const anchor = new Date();
      await a.user.update({ where: { id: userId }, data: { usageWindowStartedAt: anchor, usageRunCount: count } });
      const requests = [
        { scope: { projectId: f.projectId, tokenId: "one" }, input: { agent: "pm" } },
        { scope: { projectId: second.id, tokenId: "two" }, input: { agent: plan === "free" ? "feature-scout" : "pm" } },
      ];
      const holder = a.$extends({ query: { async $queryRaw({ args, query }) {
        const result = await query(args);
        if (JSON.stringify(args).includes("User") && JSON.stringify(args).includes("FOR UPDATE")) await locked.hook();
        return result;
      } } }) as unknown as PrismaClient;
      const contender = b.$extends({ query: { async $queryRaw({ args, query }) {
        if (JSON.stringify(args).includes("User") && JSON.stringify(args).includes("FOR UPDATE")) { waiting.release(); await waiting.hook(); }
        return query(args);
      } } }) as unknown as PrismaClient;
      const r1 = agentNext(createNextDeps(holder), requests[0].scope, requests[0].input); first = r1;
      await locked.entered();
      const r2 = agentNext(createNextDeps(contender), requests[1].scope, requests[1].input); secondRequest = r2;
      await waiting.entered(); locked.release();
      const results = await Promise.all([r1, r2]);
      assert.equal(results.filter((r) => r.ok).length, 1);
      const denied = results.find((r) => !r.ok);
      assert.ok(denied && !denied.ok && denied.code === "USAGE_LIMIT_REACHED");
      assert.equal(denied.resetAt, new Date(anchor.getTime() + 5 * 60 * 60_000).toISOString());
      assert.equal((await a.user.findUniqueOrThrow({ where: { id: userId } })).usageRunCount, count + 1);
      assert.equal(await a.agentRun.count({ where: { project: { ownerUserId: userId } } }), 1);
      const winner = requests[results.findIndex((r) => r.ok)];
      assert.ok((await agentNext(createNextDeps(b), winner.scope, winner.input)).ok);
      assert.equal((await a.user.findUniqueOrThrow({ where: { id: userId } })).usageRunCount, count + 1);
    } finally {
      try {
        locked.release(); waiting.release(); await Promise.allSettled([first, secondRequest].filter(Boolean));
        await cleanup(a, userId); if (lang) await a.template.deleteMany({ where: { lang } });
      } finally {
        await pool.disconnect();
      }
    }
  });
}

it("uses the clock after the owner lock and does not refund committed usage when its run is deleted", async () => {
  const pool = connections(1); const [db] = pool.all; const gate = checkpoint();
  let userId: string | undefined, lang: string | undefined, pending: Promise<unknown> | undefined;
  try {
    const f = await fixture(db); userId = f.userId; lang = await templates(db, [f.projectId]);
    const endsAt = Date.now() + 1200;
    await db.user.update({ where: { id: userId }, data: { usageWindowStartedAt: new Date(endsAt - 5 * 3600_000), usageRunCount: 20 } });
    const held = db.$extends({ query: { async $queryRaw({ args, query }) {
      const result = await query(args);
      if (JSON.stringify(args).includes("User") && JSON.stringify(args).includes("FOR UPDATE")) await gate.hook();
      return result;
    } } }) as unknown as PrismaClient;
    const request = agentNext(createNextDeps(held), { projectId: f.projectId, tokenId: "boundary" }, { agent: "pm" }); pending = request;
    await gate.entered(); await delay(Math.max(0, endsAt - Date.now()) + 30); gate.release();
    assert.ok((await request).ok);
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    assert.equal(user.usageRunCount, 1); assert.ok(user.usageWindowStartedAt!.getTime() >= endsAt);
    await db.agentRun.deleteMany({ where: { projectId: f.projectId } });
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: userId } })).usageRunCount, 1);
  } finally {
    try {
      gate.release(); await Promise.allSettled([pending].filter(Boolean));
      await cleanup(db, userId); if (lang) await db.template.deleteMany({ where: { lang } });
    } finally {
      await pool.disconnect();
    }
  }
});

it("run storage failure rolls back usage; invalid instructions are refused before charging", async () => {
  const pool = connections(1); const [db] = pool.all; let userId: string | undefined; let lang: string | undefined;
  try {
    const f = await fixture(db); userId = f.userId; lang = await templates(db, [f.projectId]);
    const failing = db.$extends({ query: { agentRun: { async create() { throw new Error("Injected run storage failure"); } } } }) as unknown as PrismaClient;
    const scope = { projectId: f.projectId, tokenId: "one" };
    await assert.rejects(agentNext(createNextDeps(failing), scope, { agent: "pm" }), /Injected run storage failure/);
    let user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    assert.equal(user.usageRunCount, 0); assert.equal(user.usageWindowStartedAt, null);
    assert.equal(await db.agentRun.count({ where: { projectId: f.projectId } }), 0);
    const deps = createNextDeps(db);
    await db.template.update({ where: { lang_path: { lang, path: "agents/pm.md" } }, data: { body: "## step:start\n{{missing.instruction}}\nnext: done\n" } });
    const refused = await agentNext(deps, scope, { agent: "pm" });
    assert.ok(!refused.ok && refused.reason.includes("template var missing"));
    user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    assert.equal(user.usageRunCount, 0); assert.equal(user.usageWindowStartedAt, null);
    assert.equal(await db.agentRun.count({ where: { projectId: f.projectId } }), 0);
  } finally {
    try {
      await cleanup(db, userId); if (lang) await db.template.deleteMany({ where: { lang } });
    } finally {
      await pool.disconnect();
    }
  }
});

it("reads expired state without writing and starts the next run with the database clock", async () => {
  const pool = connections(1); const [db] = pool.all; let userId: string | undefined; let lang: string | undefined;
  try {
    const f = await fixture(db); userId = f.userId; lang = await templates(db, [f.projectId]);
    const old = new Date(Date.now() - 5 * 60 * 60_000);
    await db.user.update({ where: { id: userId }, data: { usageWindowStartedAt: old, usageRunCount: 20 } });
    assert.deepEqual((await readAccountUsage(db, userId)).usage, { kind: "limited", percent: 0, resetAt: null });
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: userId } })).usageRunCount, 20);
    assert.ok((await agentNext(createNextDeps(db), { projectId: f.projectId, tokenId: "fresh" }, { agent: "pm" })).ok);
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    const run = await db.agentRun.findFirstOrThrow({ where: { projectId: f.projectId } });
    assert.equal(user.usageRunCount, 1); assert.equal(user.usageWindowStartedAt?.getTime(), run.openedAt.getTime());
    assert.ok(run.openedAt > old);
  } finally {
    try {
      await cleanup(db, userId); if (lang) await db.template.deleteMany({ where: { lang } });
    } finally {
      await pool.disconnect();
    }
  }
});

it("keeps Max's stored usage on downgrade and rejects malformed counters at the SQL boundary", async () => {
  const pool = connections(1); const [db] = pool.all; let userId: string | undefined;
  try {
    const f = await fixture(db, { plan: "max" }); userId = f.userId;
    await db.user.update({ where: { id: userId }, data: { usageWindowStartedAt: new Date(), usageRunCount: 150 } });
    assert.deepEqual((await readAccountUsage(db, userId)).usage, { kind: "unlimited" });
    await db.subscription.update({ where: { userId }, data: { plan: "pro" } });
    const usage = (await readAccountUsage(db, userId)).usage;
    assert.ok(usage.kind === "limited" && usage.percent === 100);
    await assert.rejects(db.user.update({ where: { id: userId }, data: { usageRunCount: -1 } }));
    await assert.rejects(db.user.update({ where: { id: userId }, data: { usageWindowStartedAt: null } }));
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: userId } })).usageRunCount, 150);
  } finally { try { await cleanup(db, userId); } finally { await pool.disconnect(); } }
});

it("issues once, groups exact expiries, and redeems only the chosen pass once while preserving the window", async () => {
  const pool = connections();
  const [a, b] = pool.all;
  const { userId } = await fixture(a, { plan: "pro" });
  try {
    const issued = await a.usageResetPass.findMany({ where: { userId } });
    assert.equal(issued.length, 1);
    assert.equal(issued[0].source, "signup");
    const anchor = new Date();
    const expiresAt = new Date(anchor.getTime() + 3_600_000).toISOString();
    const event = { source: "event", requestId: randomUUID(), count: 2, expiresAt };
    const grants = await Promise.all([grantUsageResets(a, userId, event), grantUsageResets(b, userId, event)]);
    assert.deepEqual(grants.sort(), ["duplicate", "granted"]);
    await assert.rejects(grantUsageResets(a, userId, { ...event, count: 5 }), /different grant/);
    await grantUsageResets(a, userId, { ...event, source: "compensation", requestId: randomUUID(), count: 1 });
    await grantUsageResets(a, userId, { ...event, requestId: randomUUID(), expiresAt: new Date(Date.parse(expiresAt) + 1).toISOString() });
    const { webSessionVersion } = await a.user.update({ where: { id: userId }, data: { usageWindowStartedAt: anchor, usageRunCount: 65 } });
    const before = await readAccountUsage(a, userId);
    assert.deepEqual(before.passes.map(p => p.count), [3, 2, 1]);
    assert.equal(before.passes[0].expiresAt, expiresAt);
    assert.equal(before.passes[2].expiresAt, null);
    assert.ok(before.usage.kind === "limited");
    const choice = { passId: before.passes[2].passId, plan: before.plan, percent: 65,
      resetAt: before.usage.resetAt, resetVersion: before.resetVersion };
    const results = await Promise.all([redeemUsageReset(a, userId, webSessionVersion, choice), redeemUsageReset(b, userId, webSessionVersion, choice)]);
    assert.deepEqual(results.sort(), ["changed", "redeemed"]);
    const after = await readAccountUsage(a, userId);
    assert.deepEqual(after.usage, { ...before.usage, percent: 0 });
    assert.deepEqual(after.passes, before.passes.slice(0, 2));
    assert.equal(after.resetVersion, before.resetVersion + 1);
    assert.ok((await a.usageResetPass.findUniqueOrThrow({ where: { id: choice.passId } })).usedAt);
    await a.user.update({ where: { id: userId }, data: { usageRunCount: 65 } });
    assert.equal(await redeemUsageReset(a, userId, webSessionVersion, { ...choice, passId: before.passes[0].passId }), "changed");
    assert.equal((await readAccountUsage(a, userId)).usage.kind, "limited");
    assert.deepEqual((await readAccountUsage(a, userId)).passes, after.passes);
  } finally {
    await cleanup(a, userId);
    await pool.disconnect();
  }
});

for (const [condition, change] of [
  ["the session is revoked", { webSessionVersion: { increment: 1 } }],
  ["the member is restricted", { restrictedAt: new Date(0) }],
] as const) {
  it(`does not redeem a usage pass if ${condition} while waiting on the owner lock`, async () => {
    const pool = connections(3);
    const [holder, contender, observer] = pool.all;
    const locked = checkpoint();
    let userId: string | undefined;
    let holding: Promise<void> | undefined;
    let redeeming: Promise<unknown> | undefined;
    try {
      ({ userId } = await fixture(holder));
      const where = { id: userId };
      const usageWindowStartedAt = new Date();
      const { webSessionVersion } = await holder.user.update({
        where, data: { usageWindowStartedAt, usageRunCount: 20 },
      });
      const before = await readAccountUsage(holder, userId);
      assert.ok(before.usage.kind === "limited" && before.usage.resetAt);
      const choice = { passId: before.passes[0].passId, resetVersion: before.resetVersion,
        plan: before.plan, percent: before.usage.percent, resetAt: before.usage.resetAt };
      const beforePasses = await holder.usageResetPass.findMany({ where: { userId }, orderBy: { id: "asc" } });

      holding = holder.$transaction(async tx => {
        await tx.user.update({ where, data: change });
        await locked.hook();
      });
      await locked.entered();
      redeeming = redeemUsageReset(contender, userId, webSessionVersion, choice);
      await waitForDatabaseLock(observer);
      locked.release();
      await holding;
      assert.equal(await redeeming, "changed");
      assert.deepEqual(await holder.usageResetPass.findMany({ where: { userId }, orderBy: { id: "asc" } }), beforePasses);
      assert.deepEqual(await holder.user.findUniqueOrThrow({ where, select: { usageWindowStartedAt: true, usageRunCount: true } }),
        { usageWindowStartedAt, usageRunCount: 20 });
      assert.equal((await readAccountUsage(holder, userId)).resetVersion, before.resetVersion);
    } finally {
      try {
        locked.release();
        await Promise.allSettled([holding, redeeming]);
        await cleanup(holder, userId);
      } finally {
        await pool.disconnect();
      }
    }
  });
}

it("does not replace an expired, foreign or spent pass, and rolls back a failed reset", async () => {
  const pool = connections();
  const [db] = pool.all;
  const { userId } = await fixture(db);
  const other = await fixture(db);
  try {
    const anchor = new Date();
    const where = { id: userId };
    const { webSessionVersion } = await db.user.update({ where, data: { usageWindowStartedAt: anchor, usageRunCount: 20 } });
    const current = await readAccountUsage(db, userId);
    assert.ok(current.usage.kind === "limited");
    const input = { passId: current.passes[0].passId, resetVersion: 0, plan: "free", percent: 100, resetAt: current.usage.resetAt };
    const foreign = await readAccountUsage(db, other.userId);
    const expired = await db.usageResetPass.create({ data: {
      userId, position: 1, source: "event", grantKey: "operator:expired",
      issuedAt: new Date(anchor.getTime() - 10000), expiresAt: anchor,
    } });
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, { ...input, passId: expired.id }), "unavailable");
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, { ...input, passId: foreign.passes[0].passId }), "unavailable");
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, { ...input, userId: other.userId }), "invalid");
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, { ...input, resetAt: anchor.toISOString() }), "changed");
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, { ...input, percent: 0 }), "invalid");
    const broken = db.$extends({ query: { user: { update() { throw new Error("rollback"); } } } }) as unknown as PrismaClient;
    await assert.rejects(redeemUsageReset(broken, userId, webSessionVersion, input), /rollback/);
    assert.deepEqual(await readAccountUsage(db, userId), current);
    assert.deepEqual(await readAccountUsage(db, other.userId), foreign);
    await db.subscription.create({ data: { userId, plan: "max" } });
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, input), "changed");
    await db.subscription.update({ where: { userId }, data: { plan: "free" } });
    await db.user.update({ where, data: { usageWindowStartedAt: new Date(anchor.getTime() - 18_000_000) } });
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, input), "changed");
    await db.user.update({ where, data: { usageWindowStartedAt: anchor } });
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, input), "redeemed");
    const reset = await readAccountUsage(db, userId);
    assert.deepEqual(reset.passes, []);
    assert.deepEqual(reset.usage, { ...current.usage, percent: 0 });
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, { ...input, resetVersion: 1 }), "changed");
    await db.user.update({ where, data: { usageRunCount: 20 } });
    assert.equal(await redeemUsageReset(db, userId, webSessionVersion, { ...input, resetVersion: 1 }), "unavailable");
    assert.equal((await db.user.findUniqueOrThrow({ where })).usageRunCount, 20);
  } finally {
    await cleanup(db, userId);
    await cleanup(db, other.userId);
    await pool.disconnect();
  }
});

it("keeps the first paid grant unique across concurrent deliveries, renewal and consumption", async () => {
  const pool = connections();
  const [a, b] = pool.all;
  const { userId } = await fixture(a);
  try {
    const gateway = { firstPaidOrderId: async () => "order-1" };
    await Promise.all([grantFirstPaymentPasses(a, gateway, userId), grantFirstPaymentPasses(b, gateway, userId)]);
    const snapshot = await readAccountUsage(a, userId);
    assert.deepEqual(snapshot.passes.map(p => [p.count, p.expiresAt]), [[4, null]]);
    const where = { userId, source: "first_payment" };
    assert.equal((await a.usageResetPass.updateMany({ where, data: { usedAt: new Date() } })).count, 3);
    await grantFirstPaymentPasses(b, { firstPaidOrderId: async () => "order-2" }, userId);
    assert.equal(await a.usageResetPass.count({ where }), 3);
    assert.equal(await a.usageResetPass.count({ where: { ...where, usedAt: null } }), 0);
    await cleanup(a, userId);
    assert.equal(await b.usageResetPass.count({ where: { userId } }), 0);
  } finally {
    await a.user.deleteMany({ where: { id: userId } });
    await pool.disconnect();
  }
});
