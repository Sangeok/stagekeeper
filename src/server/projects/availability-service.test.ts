import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Prisma } from "@/generated/prisma/client";
import { changeUserPlan, prepareUserPlanChangeIn, withAvailabilityTransaction, AvailabilityConflict } from "./availability-service";
import { loadProjectAvailability, loadProjectConnection, selectProjectForUse } from "./availability-service";
import { ProjectIntegrityError, READ_OPTIONS } from "./access-query";
import { type TransactionHost } from "./access-query";

const project = (id: string, available = true) => ({
  id, slug: id, name: id, repoOwner: "repo-owner", repo: id, ownerUserId: "u", available,
  lastSelectedAt: null as Date | null, lastSyncedAt: null as Date | null, createdAt: new Date(`2026-01-0${id === "a" ? 1 : 2}`),
});
type Event = { version: number; reason: string; availableProjectIds: string[]; addedProjectIds: string[]; removedProjectIds: string[] };

it("loads availability counts and downgrade notice without overlapping snapshot queries", async () => {
  let executing = false;
  async function query<T>(value: T): Promise<T> {
    assert.equal(executing, false, "The transaction connection is already executing a query");
    executing = true;
    try {
      await Promise.resolve();
      return value;
    } finally {
      executing = false;
    }
  }
  const at = new Date("2026-10-01T00:00:00.000Z");
  const tx = {
    $executeRaw: () => query(0),
    user: { findUniqueOrThrow: () => query({ login: "test", projectAvailabilityVersion: 7, subscription: { plan: "free" } }) },
    project: { findMany: () => query([{ ...project("a"), branch: "main", disconnectedAt: null }]) },
    boardItem: { findMany: () => query([{ projectId: "a", status: "implementing" }, { projectId: "a", status: "done" }]) },
    agentRun: { groupBy: () => query([{ projectId: "a", _count: { _all: 2 } }]) },
    projectAvailabilityEvent: { findFirst: () => query({ actor: "system", reason: "plan-downgrade", toPlan: "free", basis: "recent-activity", availableProjectIds: ["a"], at }) },
  };
  const client = { $transaction: async (run: (db: Prisma.TransactionClient) => Promise<unknown>, options: unknown) => {
    assert.deepEqual(options, READ_OPTIONS);
    return run(tx as unknown as Prisma.TransactionClient);
  } } as unknown as TransactionHost;

  assert.deepEqual(await loadProjectAvailability(client, "u"), {
    userId: "u", login: "test", plan: "free", limit: 1, version: 7, connectedCount: 1, availableCount: 1,
    projects: [{ id: "a", slug: "a", name: "a", repoOwner: "repo-owner", repo: "a", branch: "main", available: true, disconnectedAt: null, openItems: 1, openRuns: 2 }],
    notice: { basis: "recent-activity", availableProjectIds: ["a"], at: at.toISOString() },
  });
});

function connectionFixture(plan: string | null, target: Omit<ReturnType<typeof project>, "repoOwner"> & { disconnectedAt: Date | null; repoOwner: string | null } = {
  ...project("a", false), disconnectedAt: new Date("2026-10-01"), repoOwner: "repo-owner" as string | null,
}) {
  const calls: string[] = [];
  const options: unknown[] = [];
  const tx = {
    $executeRaw: async (sql: TemplateStringsArray) => { calls.push(sql.join("")); },
    user: { findUniqueOrThrow: async () => { calls.push("user"); return { login: "test", projectAvailabilityVersion: 7, subscription: plan === null ? null : { plan } }; } },
    project: { findMany: async () => { calls.push("project"); return [target, { ...project("b"), disconnectedAt: null }, { ...project("c", false), disconnectedAt: null }]; } },
  };
  const client = { $transaction: async (run: (db: Prisma.TransactionClient) => Promise<unknown>, option: unknown) => {
    options.push(option); return run(tx as unknown as Prisma.TransactionClient);
  } } as unknown as TransactionHost;
  return { client, calls, options };
}

describe("narrow connection snapshot", () => {
  for (const [plan, limit] of [["free", 1], ["pro", 5], ["max", null], [null, 1]] as const) {
    it(`returns only the target and finite ${plan ?? "default"} summary from a read-only snapshot`, async () => {
      const f = connectionFixture(plan);
      assert.deepEqual(await loadProjectConnection(f.client, "u", "a"), {
        target: { id: "a", name: "a", repoOwner: "repo-owner", repo: "a", disconnectedAt: "2026-10-01T00:00:00.000Z" },
        summary: { plan: plan ?? "free", limit, version: 7, connectedCount: 2 },
      });
      assert.deepEqual(f.calls, ["SET TRANSACTION READ ONLY", "user", "project"]);
      assert.deepEqual(f.options, [READ_OPTIONS]);
      assert.equal((await loadProjectConnection(f.client, "u", "foreign")).target, null);
    });
  }
  it("preserves owner snapshot integrity checks", async () => {
    for (const target of [
      { ...project("a", false), disconnectedAt: new Date("2026-10-01"), repoOwner: null },
      { ...project("a", true), disconnectedAt: new Date("2026-10-01"), repoOwner: "repo-owner" },
    ]) {
      const f = connectionFixture("pro", target);
      await assert.rejects(loadProjectConnection(f.client, "u", "a"), ProjectIntegrityError);
    }
    const f = connectionFixture("free", { ...project("a", true), disconnectedAt: null, repoOwner: "repo-owner" });
    await assert.rejects(loadProjectConnection(f.client, "u", "a"), ProjectIntegrityError);
  });
});

function fixture(plan: string, projects = [project("a"), project("b", false)]) {
  let state = { plan, version: 7, projects, events: [] as Event[], writes: [] as unknown[] };
  const options: unknown[] = [];
  const client = {
    async $transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, option: unknown): Promise<T> {
      options.push(option);
      const before = structuredClone(state);
      const tx = {
        $queryRaw: async () => [],
        user: {
          findUniqueOrThrow: async () => ({ login: "test", projectAvailabilityVersion: state.version, subscription: { plan: state.plan } }),
          updateMany: async ({ where }: { where: { projectAvailabilityVersion: number } }) => {
            if (state.version !== where.projectAvailabilityVersion) return { count: 0 };
            state.version++; return { count: 1 };
          },
        },
        project: {
          findMany: async () => state.projects,
          update: async ({ where, data }: { where: { id: string }; data: Partial<ReturnType<typeof project>> }) => {
            Object.assign(state.projects.find((p) => p.id === where.id)!, data);
          },
          updateMany: async ({ where, data }: { where: { ownerUserId: string; available?: boolean; id: { in: string[] } }; data: { available: boolean } }) => {
            const updated = state.projects.filter((p) => p.ownerUserId === where.ownerUserId && where.id.in.includes(p.id) &&
              (where.available === undefined || p.available === where.available));
            for (const p of updated) p.available = data.available;
            return { count: updated.length };
          },
        },
        subscription: { upsert: async ({ update }: { update: { plan: string } }) => { state.plan = update.plan; state.writes.push(update); } },
        projectAvailabilityEvent: { create: async ({ data }: { data: Event }) => { state.events.push(data); } },
        agentRun: { findMany: async () => [] },
      };
      try { return await run(tx as unknown as Prisma.TransactionClient); }
      catch (error) { state = before; throw error; }
    },
  } as TransactionHost;
  return { client, state: () => state, options };
}

describe("project availability transactions", () => {
  it("retries raw PostgreSQL lock conflicts in current adapter and legacy Prisma metadata, but propagates unrelated SQL errors", async () => {
    for (const sqlState of ["40001", "40P01"]) for (const meta of [
      { code: sqlState },
      { driverAdapterError: { cause: { originalCode: sqlState, kind: "TransactionWriteConflict" } } },
    ]) {
      let calls = 0;
      const client = { $transaction: async () => { if (++calls === 1) throw { code: "P2010", meta }; return "committed"; } } as unknown as TransactionHost;
      assert.equal(await withAvailabilityTransaction(client, async () => "unused"), "committed");
      assert.equal(calls, 2);
    }
    let calls = 0;
    const unrelated = { $transaction: async () => { calls++; throw { code: "P2010", meta: { driverAdapterError: { cause: { originalCode: "42P01" } } } }; } } as unknown as TransactionHost;
    await assert.rejects(withAvailabilityTransaction(unrelated, async () => "unused"));
    assert.equal(calls, 1);
    calls = 0;
    const exhausted = { $transaction: async () => { calls++; throw { code: "P2010", meta: { code: "40001" } }; } } as unknown as TransactionHost;
    await assert.rejects(withAvailabilityTransaction(exhausted, async () => "unused"), AvailabilityConflict);
    assert.equal(calls, 3);
  });
  it("replaces the confirmed Free project and writes one exact event", async () => {
    const f = fixture("free");
    const result = await selectProjectForUse(f.client, { userId: "u", targetProjectId: "b", replacementProjectId: "a", expectedVersion: 7 });
    assert.deepEqual(result, { status: "success", changed: true, version: 8, availableProjectIds: ["b"] });
    assert.equal(f.state().projects[0].available, false);
    assert.ok(f.state().projects[1].lastSelectedAt instanceof Date);
    assert.deepEqual(f.state().events.map((e) => [e.version, e.reason, e.addedProjectIds, e.removedProjectIds, e.availableProjectIds]), [[8, "use-project", ["b"], ["a"], ["b"]]]);
    assert.deepEqual(f.options[0], { isolationLevel: "Serializable", maxWait: 5000, timeout: 30000 });
  });
  it("rejects stale even if the target is already selected; a current-version duplicate is a no-op", async () => {
    const f = fixture("free"); const before = structuredClone(f.state());
    assert.deepEqual(await selectProjectForUse(f.client, { userId: "u", targetProjectId: "a", expectedVersion: 6 }), { status: "stale", currentVersion: 7 });
    assert.deepEqual(await selectProjectForUse(f.client, { userId: "u", targetProjectId: "a", expectedVersion: 7 }), { status: "success", changed: false, version: 7, availableProjectIds: ["a"] });
    assert.deepEqual(f.state(), before);
  });
  for (const plan of ["pro", "max"]) it(`${plan} spare slots never remove a submitted replacement`, async () => {
    const f = fixture(plan);
    const result = await selectProjectForUse(f.client, { userId: "u", targetProjectId: "b", replacementProjectId: "a", expectedVersion: 7 });
    assert.equal(result.status, "success"); assert.deepEqual(f.state().projects.map((p) => p.available), [true, true]);
    assert.deepEqual(f.state().events[0].removedProjectIds, []);
  });
  it("rejects unknown target or replacement and full Pro without a replacement with zero writes", async () => {
    const f = fixture("pro", ["a", "b", "c", "d", "e"].map((id) => project(id)).concat(project("f", false)));
    const before = structuredClone(f.state());
    for (const input of [{ targetProjectId: "foreign" }, { targetProjectId: "f", replacementProjectId: "foreign" }, { targetProjectId: "f" }]) {
      assert.equal((await selectProjectForUse(f.client, { userId: "u", expectedVersion: 7, ...input })).status, "error");
    }
    assert.deepEqual(f.state(), before);
  });
  it("upgrades without filling slots or increasing the selection version", async () => {
    const f = fixture("free");
    assert.deepEqual(await changeUserPlan(f.client, { userId: "u", plan: "max" }), { plan: "max", version: 7, availableProjectIds: ["a"] });
    assert.equal(f.state().events.length, 0); assert.equal(f.state().projects[1].available, false);
  });
  it("records a hand-set plan as manual and a Polar plan with its subscription facts", async () => {
    const manual = fixture("free");
    await changeUserPlan(manual.client, { userId: "u", plan: "pro", note: "beta" });
    assert.deepEqual(manual.state().writes, [{ plan: "pro", source: "manual", note: "beta" }]);
    const syncedAt = new Date("2026-12-21"), currentPeriodEnd = new Date("2027-01-21");
    const polar = fixture("free");
    await changeUserPlan(polar.client, { userId: "u", plan: "pro", billing: { syncedAt, subscription: { id: "s1", status: "active", interval: "month", currentPeriodEnd, cancelAtPeriodEnd: false } } });
    assert.deepEqual(polar.state().writes, [{
      plan: "pro", source: "polar", syncedAt, polarSubscriptionId: "s1", polarStatus: "active", billingInterval: "month", currentPeriodEnd, cancelAtPeriodEnd: false,
    }]);
    const ended = fixture("pro", [project("a")]);
    await changeUserPlan(ended.client, { userId: "u", plan: "free", billing: { syncedAt, subscription: null } });
    assert.deepEqual(ended.state().writes, [{ plan: "free", source: "polar", syncedAt }]);
  });
  it("downgrades only the current set and preserves selection timestamps", async () => {
    const a = project("a"); a.lastSelectedAt = new Date("2026-01-10");
    const f = fixture("pro", [a, project("b"), project("c", false)]);
    const result = await changeUserPlan(f.client, { userId: "u", plan: "free" });
    assert.deepEqual(result.availableProjectIds, ["a"]); assert.equal(result.version, 8);
    assert.equal(f.state().events[0].reason, "plan-downgrade"); assert.equal(f.state().projects[2].available, false);
    assert.deepEqual(f.state().projects[0].lastSelectedAt, a.lastSelectedAt);
  });
  it("prepares the exact downgrade without writing and applies it within the caller transaction", async () => {
    const available = project("b");
    available.lastSelectedAt = new Date("2026-01-10");
    const f = fixture("pro", [project("a"), available, project("c", false)]);
    await f.client.$transaction(async (tx) => {
      const before = structuredClone(f.state());
      const { applyIn, ...prepared } = await prepareUserPlanChangeIn(tx, { userId: "u", plan: "free", note: "existing note" });
      assert.deepEqual(prepared, {
        fromPlan: "pro", version: 7, currentProjectIds: ["a", "b"], availableProjectIds: ["b"], removedProjectIds: ["a"],
      });
      assert.deepEqual(f.state(), before);
      assert.deepEqual(await applyIn(), { plan: "free", version: 8, availableProjectIds: ["b"] });
    });
    assert.deepEqual(f.state().writes, [{ plan: "free", source: "manual", note: "existing note" }]);
    assert.deepEqual(f.state().projects.map((p) => [p.id, p.available]), [["a", false], ["b", true], ["c", false]]);
    assert.deepEqual(f.state().events[0].removedProjectIds, ["a"]);
  });
  it("leaves no plan write or event when the prepared removal no longer has the same owner", async () => {
    const f = fixture("pro", [project("a"), project("b")]);
    const before = structuredClone(f.state());
    await assert.rejects(f.client.$transaction(async (tx) => {
      const { applyIn, removedProjectIds } = await prepareUserPlanChangeIn(tx, { userId: "u", plan: "free", note: null });
      f.state().projects.find(({ id }) => id === removedProjectIds[0])!.ownerUserId = "another-user";
      await applyIn();
    }), AvailabilityConflict);
    assert.deepEqual(f.state(), before);
  });
  it("allows an empty selection but rejects an over-cap state instead of repairing it", async () => {
    const empty = fixture("free", [project("a", false)]);
    assert.equal((await selectProjectForUse(empty.client, { userId: "u", targetProjectId: "a", expectedVersion: 7 })).status, "success");
    for (const projects of [[project("a"), project("b")]]) {
      const f = fixture("free", projects); const before = structuredClone(f.state());
      const result = await selectProjectForUse(f.client, { userId: "u", targetProjectId: "a", expectedVersion: 7 });
      assert.equal(result.status, "error"); assert.deepEqual(f.state(), before);
    }
  });
  it("retries only serialization/CAS conflicts, at most three fresh transactions", async () => {
    let calls = 0;
    const client = { $transaction: async () => { calls++; throw { code: "P2034" }; } } as unknown as TransactionHost;
    await assert.rejects(() => withAvailabilityTransaction(client, async () => 1), AvailabilityConflict);
    assert.equal(calls, 3);
    calls = 0;
    const fatal = { $transaction: async () => { calls++; throw { code: "P2002" }; } } as unknown as TransactionHost;
    await assert.rejects(() => withAvailabilityTransaction(fatal, async () => 1));
    assert.equal(calls, 1);
  });
});
