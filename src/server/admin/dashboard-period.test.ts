import assert from "node:assert/strict";
import { it } from "node:test";
import { dashboardPeriod } from "./dashboard-period";

const clock = new Date("2026-12-12T15:00:00.000Z");

it("compares only aligned completed Korean calendar days", () => {
  for (const [from, until, compare, expected] of [
    ["2026-12-01", "2026-12-02", "previous", { state: "available", from: "2026-11-30", until: "2026-12-01" }],
    ["2026-12-01", "2026-12-08", "previous", { state: "available", from: "2026-11-24", until: "2026-12-01" }],
    ["2026-12-01", "2026-12-08", "month", { state: "available", from: "2026-11-01", until: "2026-11-08" }],
    ["2026-01-02", "2026-01-09", "month", { state: "available", from: "2025-12-02", until: "2025-12-09" }],
    ["2024-03-29", "2024-03-30", "month", { state: "available", from: "2024-02-29", until: "2024-03-01" }],
    ["2025-03-29", "2025-03-30", "month", { state: "unaligned" }],
    ["2026-03-31", "2026-04-01", "month", { state: "unaligned" }],
    ["2026-05-31", "2026-06-02", "month", { state: "unaligned" }],
    ["2026-04-29", "2026-05-02", "month", { state: "unaligned" }],
    ["2026-04-01", "2026-05-03", "month", { state: "unaligned" }],
    ["0001-01-01", "0001-01-02", "previous", { state: "unaligned" }],
    ["0001-01-01", "0001-01-02", "month", { state: "unaligned" }],
    ["2026-12-01", "2026-12-14", "previous", { state: "partial" }],
    ["2026-12-01", "2026-12-14", "none", { state: "off" }],
  ] as const) {
    const value = dashboardPeriod({ from, until, compare }, clock);
    assert.deepEqual(value?.comparison, expected, [from, until, compare].join(" "));
    assert.deepEqual(value?.previous, expected.state === "available" ? { from: expected.from, until: expected.until, asOf: clock } : null);
  }
  const crossing = { from: "2026-12-12", until: "2026-12-13", compare: "previous" };
  assert.equal(dashboardPeriod(crossing, new Date(clock.getTime() - 1))?.comparison.state, "partial");
  assert.equal(dashboardPeriod(crossing, clock)?.comparison.state, "available");
});

it("rejects other shapes, impossible dates and durations outside 1–90 days", () => {
  const normal = { from: "2026-01-01", until: "2026-04-01", compare: "none" };
  assert.equal(dashboardPeriod(normal, clock)?.period.until, normal.until);
  assert.equal(dashboardPeriod({ from: "9999-12-29", until: "9999-12-31", compare: "previous" },
    new Date("9999-12-30T15:00:00Z"))?.comparison.state, "available");
  for (const input of [
    null, [], {}, { from: normal.from, until: normal.until }, { ...normal, compare: "custom" }, { ...normal, compare: null },
    { ...normal, memberRef: "fixture" }, { ...normal, previous: "2026-01-01" }, { ...normal, tab: "projects" },
    { ...normal, from: "0000-01-01" }, { ...normal, from: "10000-01-01" }, { ...normal, from: "2026-1-01" },
    { ...normal, from: "2026-02-29" }, { ...normal, from: "2026-04-31" }, { ...normal, from: "2026-01-01T00:00:00Z" },
    { ...normal, until: normal.from }, { ...normal, until: "2025-01-01" }, { ...normal, until: "2026-04-02" },
    { from: "2026-12-13", until: "2026-12-15", compare: "previous" },
  ]) assert.equal(dashboardPeriod(input, clock), null);
});
