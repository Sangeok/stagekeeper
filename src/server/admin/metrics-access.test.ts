import assert from "node:assert/strict";
import { it } from "node:test";
import type { Prisma } from "@/generated/prisma/client";
import { excludedMetricsGitHubIds, isolatedMetricsDatabase, metricsPeriod } from "./metrics-access";
import { pipelineMetricsIn } from "./pipeline-metrics";

it("limits inclusive Korean dates to a 90-day window and uses the database clock for the latest end", () => {
  const beforeMidnight = new Date("2026-03-01T14:59:59.999Z");
  const koreanMidnight = new Date("2026-03-01T15:00:00.000Z");
  const tomorrow = { from: "2026-03-02", until: "2026-03-03" };
  assert.equal(metricsPeriod(tomorrow, beforeMidnight), null);
  assert.deepEqual(metricsPeriod(tomorrow, koreanMidnight), { ...tomorrow, asOf: koreanMidnight });
  const ninety = { from: "2024-01-01", until: "2024-03-31" };
  assert.deepEqual(metricsPeriod(ninety, koreanMidnight), { ...ninety, asOf: koreanMidnight });
  for (const invalid of [
    { from: "2024-01-01", until: "2024-04-01" },
    { from: "2024-02-29", until: "2024-02-29" },
    { from: "2025-02-29", until: "2025-03-01" },
    { from: "2024-02-29T00:00:00Z", until: "2024-03-01" },
    { from: "0000-01-01", until: "0000-01-02" },
    { ...tomorrow, memberRef: "fixture" },
    { ...tomorrow, reasonCode: "execution_support" },
  ]) assert.equal(metricsPeriod(invalid, koreanMidnight), null);
});

it("validates explicit account exclusions and binds local aggregation to an isolated PostgreSQL URL", () => {
  assert.deepEqual(excludedMetricsGitHubIds(undefined), []);
  assert.deepEqual(excludedMetricsGitHubIds(""), []);
  assert.deepEqual(excludedMetricsGitHubIds("71, 3,71"), [71, 3]);
  for (const invalid of [" ", "1,,2", "1,", "0", "-1", "2.5", "2e3", "2147483648", "0x34"])
    assert.throws(() => excludedMetricsGitHubIds(invalid), /Invalid metrics exclusions/);
  assert.equal(isolatedMetricsDatabase("local", "postgresql://127.0.0.1:54736/stagekeeper_test_suite"), "stagekeeper_test_suite");
  assert.equal(isolatedMetricsDatabase("local", "postgres://[::1]/stagekeeper_test_CI"), "stagekeeper_test_CI");
  assert.equal(isolatedMetricsDatabase("preview", "postgres://localhost/stagekeeper_test_ci"), null);
  for (const invalid of [
    "postgresql://transient.example/stagekeeper_test_suite",
    "postgresql://127.0.0.1/stagekeeper_production",
    "postgresql://127.0.0.1/stagekeeper_test_suite?host=transient.example",
    "postgresql://127.0.0.1/stagekeeper_test_suite?dbname=stagekeeper",
    "postgresql://127.0.0.1/%",
    "https://127.0.0.1/stagekeeper_test_suite",
  ]) assert.equal(isolatedMetricsDatabase("local", invalid), null);
});

it("performs no aggregate reads for rejected requests and bounds local aggregation to three parameterized queries", async t => {
  const saved = process.env;
  process.env = {
    ...saved, ADMIN_REALM: "local", DATABASE_URL: "postgres://localhost/stagekeeper_test_fixture",
    ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "73,91",
  };
  t.after(() => { process.env = saved; });
  const period = { from: "2026-03-01", until: "2026-03-02" };
  const asOf = new Date("2026-03-01T08:00:00.000Z");
  const counts = { count: 0, meanMs: null, medianMs: null, p95Ms: null };
  const runs = {
    started: { work: 0, item: 0, agent: 0 }, current: { work: 0, item: 1, gate: 0, held: 1 },
    ended: { total: 0, completed: 0, eligible: 0, confirmed: 0 },
    duration: counts, daily: [{ day: period.from, started: 0, ended: 0, completed: 0 }], breakdown: [],
  };
  const attemptMetrics = { attempts: { groups: 0, firstSuccess: 0, retried: 0, retries: 0, unresolved: 0 }, breakdown: [] };
  const activity = { timing: { since: null, rows: [] }, interventions: { web: 0, session: 0, planRevisions: 0 }, outcomes: [] };
  let database = "stagekeeper_test_other";
  const calls: { sql: string; parameters: unknown[] }[] = [];
  const tx = {
    async $queryRaw(parts: TemplateStringsArray, ...parameters: unknown[]) {
      const sql = parts.join("?");
      calls.push({ sql, parameters });
      if (sql.includes("current_database")) return [{ name: database }];
      if (sql.includes("ended_items")) return [{ data: runs }];
      if (sql.includes("window_attempts")) return [{ data: attemptMetrics }];
      return [{ data: activity }];
    },
  } as unknown as Prisma.TransactionClient;
  const permissions = ["pipelines.metrics"];
  assert.deepEqual(await pipelineMetricsIn(tx, period, ["members.list", "pipelines.read"], asOf), { status: 403 });
  assert.deepEqual(await pipelineMetricsIn(tx, { ...period, timezone: "UTC" }, permissions, asOf), { status: 400 });
  process.env.ADMIN_REALM = "preview";
  assert.equal((await pipelineMetricsIn(tx, period, permissions, asOf)).data?.state, "withheld");
  assert.equal(calls.length, 0);
  process.env.ADMIN_REALM = "local";
  assert.equal((await pipelineMetricsIn(tx, period, permissions, asOf)).data?.state, "withheld");
  assert.equal(calls.length, 1);
  calls.length = 0;
  database = "stagekeeper_test_fixture";
  const allowed = await pipelineMetricsIn(tx, period, permissions, asOf);
  assert.equal(allowed.data?.state, "empty");
  assert.equal(allowed.data?.data?.current.held, 1);
  assert.equal(calls.length, 4);
  for (const { sql, parameters } of calls.slice(1)) {
    assert(!sql.includes(period.from));
    assert((parameters[0] as Prisma.Sql).values.includes(period.from));
    assert((parameters[0] as Prisma.Sql).values.includes(period.until));
    assert((parameters[0] as Prisma.Sql).values.includes(73));
    assert((parameters[0] as Prisma.Sql).values.includes(91));
  }
});
