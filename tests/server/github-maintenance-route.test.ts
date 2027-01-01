import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import type { runProductionBillingCandidate, runProductionBillingEvidence } from "../../src/server/billing/api.server";
import type { maintainGitHubConnections } from "../../src/server/github/api.server";
import { loadModule } from "./fixtures/load-module";

const routePath = "src/app/api/cron/github-maintenance/route.ts";
const secret = "test-cron-secret-".repeat(4);
const summary = { attemptsDeleted: 2, deliveriesDeleted: 1, connectionsExpired: 3, credentialsRotated: 0, cleanupComplete: true, cleanupBatches: 4 };

let purges = 0;
let reconciliations = 0;
let reconcile: () => Promise<{ checked: number; failed: number; purged: number } | null> = async () => null;

type Evidence = {
  mode: string;
  run: typeof runProductionBillingEvidence;
  now?: () => number;
  candidate?: { mode?: string; run: typeof runProductionBillingCandidate };
};
type Shadow = { mode?: string; observe: () => Promise<unknown> };

function route(
  cronSecret: string | undefined, maintain: typeof maintainGitHubConnections, evidence?: Evidence, shadow?: Shadow,
  purge = async () => { purges++; return 0; },
): typeof import("../../src/app/api/cron/github-maintenance/route") {
  return loadModule(routePath, {
    "@/server/github/api.server": { maintainGitHubConnections: maintain },
    "@/server/account/api.server": { purgeAccountDeletionRecords: purge },
    "@/server/billing/api.server": {
      reconcilePolarSubscriptions: async () => { reconciliations++; return reconcile(); },
      runProductionBillingEvidence: evidence?.run,
      runProductionBillingCandidate: evidence?.candidate?.run,
      observeBillingShadow: shadow?.observe,
    },
  }, {
    process: { env: {
      CRON_SECRET: cronSecret, STAGEKEEPER_BILLING_EVIDENCE_MODE: evidence?.mode, STAGEKEEPER_BILLING_SHADOW: shadow?.mode,
      STAGEKEEPER_BILLING_CANDIDATE: evidence?.candidate?.mode,
    } },
    Date: evidence?.now ? { now: evidence.now } : Date, Buffer, Response,
  });
}

it("rejects missing, weak or incorrect cron authentication without running maintenance", async () => {
  let calls = 0;
  const maintain = async () => { calls++; return summary; };
  const cases = [
    { configured: undefined, authorization: "Bearer undefined", status: 503 },
    { configured: "", authorization: "Bearer ", status: 503 },
    { configured: "short", authorization: "Bearer short", status: 503 },
    { configured: secret, authorization: "", status: 401 },
    { configured: secret, authorization: `Bearer ${"x".repeat(secret.length)}`, status: 401 },
    { configured: secret, authorization: secret, status: 401 },
  ];
  for (const input of cases) {
    const response = await route(input.configured, maintain).GET(new Request("https://stagekeeper.test/api/cron/github-maintenance", {
      headers: { authorization: input.authorization },
    }));
    assert.equal(response.status, input.status);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal(calls, 0);
  assert.equal(purges, 0);
  assert.equal(reconciliations, 0);
});

it("runs authenticated cleanup without key rotation and returns an uncached summary", async () => {
  const calls: boolean[] = [];
  const handler = route(secret, async rotate => { calls.push(rotate); return summary; });
  const response = await handler.GET(new Request("https://stagekeeper.test/api/cron/github-maintenance?rotate=true", {
    headers: { authorization: `Bearer ${secret}` },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), summary);
  assert.deepEqual(calls, [false]);
});

it("removes expired account deletion records in the same authenticated run", async () => {
  const before = purges;
  const response = await route(secret, async () => summary).GET(new Request("https://stagekeeper.test/api/cron/github-maintenance", {
    headers: { authorization: `Bearer ${secret}` },
  }));
  assert.equal(response.status, 200);
  assert.equal(purges, before + 1);
});

it("re-reads Polar subscriptions in the same run and keeps the GitHub answer when that step fails", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  const failure = t.mock.method(console, "error", () => undefined);
  const before = reconciliations;
  const get = () => route(secret, async () => summary).GET(new Request("https://stagekeeper.test/api/cron/github-maintenance", {
    headers: { authorization: `Bearer ${secret}` },
  }));
  try {
    reconcile = async () => ({ checked: 2, failed: 1, purged: 0 });
    const partial = await get();
    reconcile = async () => { throw new Error("polar down"); };
    const failed = await get();
    for (const response of [partial, failed]) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), summary);
    }
    assert.equal(reconciliations, before + 2);
    assert.equal(warning.mock.callCount(), 1);
    assert.equal(failure.mock.callCount(), 1);
  } finally {
    reconcile = async () => null;
  }
});

it("reports a failed run without exposing database errors or secrets", async () => {
  const handler = route(secret, async () => { throw new Error(`database-credential ${secret}`); });
  const response = await handler.GET(new Request("https://stagekeeper.test/api/cron/github-maintenance", {
    headers: { authorization: `Bearer ${secret}` },
  }));
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { error: "GitHub repository maintenance failed." });
});


it("identifies the failing mandatory stage without logging the request, exception, or running later stages", async t => {
  const failure = t.mock.method(console, "error", () => undefined);
  const request = new Request("https://stagekeeper.test/api/cron/github-maintenance", {
    headers: { authorization: `Bearer ${secret}`, "x-request-id": "private-fixture-header" },
  });
  const privateDetail = "postgres://fixture:secret@internal.invalid/db?account=customer-private";
  const raw = Object.assign(new Error(privateDetail), { code: "P2010", meta: {
    driverAdapterError: { cause: { originalCode: "55P03", message: privateDetail } },
  } });
  const cases = [
    { stage: "github-connections", fault: raw, reason: "sql-lock", order: ["github"] },
    { stage: "account-deletion-purge", fault: { code: "P2028", message: privateDetail }, reason: "transaction", order: ["github", "purge"] },
    { stage: "account-deletion-purge", fault: { code: "P2010", meta: { code: "57014", message: privateDetail } }, reason: "sql-cancelled", order: ["github", "purge"] },
    { stage: "account-deletion-purge", fault: { code: "08006" }, reason: "connection", order: ["github", "purge"] },
    { stage: "account-deletion-purge", fault: { get code() { throw new Error(privateDetail); } }, reason: "other", order: ["github", "purge"] },
    { stage: "account-deletion-purge", fault: { code: privateDetail, stack: secret }, reason: "other", order: ["github", "purge"] },
  ];
  const before = reconciliations;
  for (const entry of cases) {
    const order: string[] = [];
    const handler = route(secret, async () => {
      order.push("github");
      if (entry.stage === "github-connections") throw entry.fault;
      return summary;
    }, undefined, undefined, async () => { order.push("purge"); throw entry.fault; });
    const response = await handler.GET(request);
    assert.equal(response.status, 500);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { error: "GitHub repository maintenance failed." });
    assert.deepEqual(order, entry.order);
  }
  assert.equal(reconciliations, before);
  assert.deepEqual(failure.mock.calls.map(call => structuredClone(call.arguments)), cases.map(entry =>
    ["Maintenance request failed.", { stage: entry.stage, reason: entry.reason }]));
});

it("runs ledger maintenance only after authentication and subscription sync with the remaining time", async t => {
  const info = t.mock.method(console, "info", () => undefined);
  const calls: string[] = [];
  let now = 1000;
  const plan = {
    status: "dry-run" as const, total: 1, minimumRequests: 7, applied: 0, unchanged: 0, deferred: 0, failed: 0, remaining: 1, requests: 0,
  };
  const evidence = {
    mode: "dry-run", now: () => now,
    run: async (remaining: number) => {
      calls.push("ledger");
      assert.equal(remaining, 200_000);
      return plan;
    },
  };
  const maintain = async () => { calls.push("cleanup"); return summary; };
  const get = (authorization: string, mode: string) => route(secret, maintain, { ...evidence, mode }).GET(
    new Request("https://stagekeeper.test/api/cron/github-maintenance", { headers: { authorization } }),
  );
  try {
    reconcile = async () => { calls.push("subscriptions"); now += 100_000; return null; };
    assert.equal((await get("wrong", "dry-run")).status, 401);
    assert.deepEqual(calls, []);
    const disabled = await get(`Bearer ${secret}`, "apply ");
    assert.deepEqual(await disabled.json(), summary);
    assert.deepEqual(calls, ["cleanup", "subscriptions"]);
    calls.length = 0;
    const response = await get(`Bearer ${secret}`, "dry-run");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), summary);
    assert.deepEqual(calls, ["cleanup", "subscriptions", "ledger"]);
    assert.equal(info.mock.callCount(), 1);
    assert.deepEqual(Array.from(info.mock.calls[0].arguments), ["Billing evidence reconciliation.", plan]);
  } finally {
    reconcile = async () => null;
  }
});

it("isolates ledger failures from subscription sync and omits exception details from the response and logs", async t => {
  const warn = t.mock.method(console, "warn", () => undefined);
  const error = t.mock.method(console, "error", () => undefined);
  const result = {
    status: "partial" as const, total: 2, minimumRequests: 10, applied: 1, unchanged: 0, deferred: 1, failed: 0, remaining: 1, requests: 12,
  };
  const get = (run: typeof runProductionBillingEvidence) => route(secret, async () => summary, { mode: "apply", run }).GET(
    new Request("https://stagekeeper.test/api/cron/github-maintenance", { headers: { authorization: `Bearer ${secret}` } }),
  );
  try {
    reconcile = async () => { throw new Error("subscription detail"); };
    const partial = await get(async () => result);
    reconcile = async () => null;
    const failed = await get(async () => { throw new Error("private ledger detail"); });
    for (const response of [partial, failed]) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), summary);
    }
    assert.equal(warn.mock.callCount(), 1);
    assert.deepEqual(Array.from(warn.mock.calls[0].arguments), ["Billing evidence reconciliation.", result]);
    assert.deepEqual(error.mock.calls.map(call => Array.from(call.arguments)), [
      ["Polar subscription reconciliation failed."], ["Billing evidence reconciliation failed."],
    ]);
  } finally {
    reconcile = async () => null;
  }
});

it("observes the comparison only after authenticated maintenance and keeps failed diagnostics out of the response", async t => {
  const error = t.mock.method(console, "error", () => undefined);
  const calls: string[] = [];
  const get = (mode: string | undefined, authorization = `Bearer ${secret}`) => route(secret, async () => {
    calls.push("cleanup");
    return summary;
  }, undefined, { mode, observe: async () => {
    calls.push("shadow");
    throw new Error("private fixture details");
  } }).GET(new Request("https://stagekeeper.test/api/cron/github-maintenance", { headers: { authorization } }));

  assert.equal((await get("compare", "wrong")).status, 401);
  for (const mode of [undefined, "Compare", "compare "]) {
    assert.deepEqual(await (await get(mode)).json(), summary);
  }
  assert.deepEqual(calls, ["cleanup", "cleanup", "cleanup"]);
  const response = await get("compare");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), summary);
  assert.deepEqual(calls.slice(-2), ["cleanup", "shadow"]);
  assert.deepEqual(error.mock.calls.map(call => Array.from(call.arguments)), [["Billing shadow observation failed."]]);
});

it("requires authentication and exact apply and collect flags before calling the candidate collector", async t => {
  t.mock.method(console, "info", () => undefined);
  const candidate = t.mock.fn(async () => ({
    status: "unchanged" as const, requests: 9, rows: undefined, changed: 0, excluded: 0, elapsedMs: 10,
  }));
  const get = (mode: string, collect?: string, authorization = `Bearer ${secret}`) => route(secret, async () => summary, {
    mode, candidate: { mode: collect, run: candidate },
    run: async () => ({
      status: "empty", total: 0, minimumRequests: 0, applied: 0, unchanged: 0, deferred: 0, failed: 0, remaining: 0, requests: 0,
    }),
  }, { mode: "compare", observe: async () => null }).GET(
    new Request("https://stagekeeper.test/api/cron/github-maintenance", { headers: { authorization } }),
  );

  assert.equal((await get("apply", "collect", "wrong")).status, 401);
  for (const collect of [undefined, "compare", "Collect", "collect "]) {
    assert.deepEqual(await (await get("apply", collect)).json(), summary);
  }
  for (const mode of ["dry-run", "apply ", ""]) {
    assert.deepEqual(await (await get(mode, "collect")).json(), summary);
  }
  assert.equal(candidate.mock.callCount(), 0);
  assert.deepEqual(await (await get("apply", "collect")).json(), summary);
  assert.equal(candidate.mock.callCount(), 1);
});

it("runs candidate collection last with the remaining time and isolates its failure from the maintenance response", async t => {
  const error = t.mock.method(console, "error", () => undefined);
  const calls: string[] = [];
  let now = 1000;
  const handler = route(secret, async () => { calls.push("cleanup"); return summary; }, {
    mode: "apply", now: () => now,
    run: async () => {
      calls.push("ledger");
      now += 120_000;
      throw new Error("private ledger detail");
    },
    candidate: { mode: "collect", run: async remaining => {
      calls.push("candidate");
      assert.equal(remaining, 75_000);
      throw new Error("private candidate detail");
    } },
  }, { mode: "compare", observe: async () => { calls.push("shadow"); now += 105_000; return null; } });

  const response = await handler.GET(new Request("https://stagekeeper.test/api/cron/github-maintenance", {
    headers: { authorization: `Bearer ${secret}` },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), summary);
  assert.deepEqual(calls, ["cleanup", "ledger", "shadow", "candidate"]);
  assert.deepEqual(error.mock.calls.map(call => Array.from(call.arguments)), [
    ["Billing evidence reconciliation failed."], ["Billing candidate collection failed."],
  ]);
});

it("reports unfinished cleanup without retrying it inside the HTTP request", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  let calls = 0;
  const unfinished = { ...summary, cleanupComplete: false };
  const handler = route(secret, async () => { calls++; return unfinished; });
  const response = await handler.GET(new Request("https://stagekeeper.test/api/cron/github-maintenance", {
    headers: { authorization: `Bearer ${secret}` },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), unfinished);
  assert.equal(calls, 1);
  assert.equal(warning.mock.callCount(), 1);
  assert.deepEqual(Array.from(warning.mock.calls[0].arguments), ["GitHub repository cleanup has remaining work.", unfinished]);
});

it("schedules the maintenance route once a day within its execution limit", () => {
  const config = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
  const job = config.crons.find(entry => `src/app${entry.path}/route.ts` === routePath);
  assert.equal(job?.schedule, "0 18 * * *");
  const handler = route(secret, async () => summary);
  assert.equal(handler.runtime, "nodejs");
  const secondsBetweenRuns = 24 * 60 * 60;
  assert.ok(handler.maxDuration > 0 && handler.maxDuration < secondsBetweenRuns);
});
