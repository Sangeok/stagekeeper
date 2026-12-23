import assert from "node:assert/strict";
import { it } from "node:test";
import { parseServiceGuidance, type ServiceGuidanceSnapshot } from "./guidance";

const asOf = "2026-12-13T14:30:00.125Z";
const startsAt = "2026-12-13T15:30:05.378Z";
const endsAt = "2026-12-13T16:30:25.456Z";
const snapshot = {
  version: 1, asOf, surface: "projects", projectGuide: true, nextChangeAt: startsAt,
  notice: { kind: "maintenance", title: "Maintenance window", message: "Reviewing the queue.", state: "upcoming", startsAt, endsAt },
} satisfies ServiceGuidanceSnapshot;

it("accepts only this surface's live or upcoming notice and its actual next transition", () => {
  assert.deepEqual(parseServiceGuidance(snapshot, "projects"), snapshot);
  const live = { ...snapshot, asOf: startsAt, nextChangeAt: endsAt, notice: { ...snapshot.notice, state: "live" } };
  assert.deepEqual(parseServiceGuidance(live, "projects"), live);
  assert.equal(parseServiceGuidance(snapshot, "devices"), null);
  assert.equal(parseServiceGuidance({ ...snapshot, surface: "devices" }, "devices"), null);
  assert.equal(parseServiceGuidance({ ...snapshot, notice: { ...snapshot.notice, kind: "announcement" } }, "projects"), null);
  assert.equal(parseServiceGuidance({ ...snapshot, nextChangeAt: endsAt }, "projects"), null);
  assert.equal(parseServiceGuidance({ ...live, asOf: endsAt }, "projects"), null);
  assert.equal(parseServiceGuidance({ ...snapshot, asOf: "2026-02-31T14:30:00.125Z" }, "projects"), null);
  assert.equal(parseServiceGuidance({ ...snapshot, notice: { ...snapshot.notice, internalOwner: "private" } }, "projects"), null);
  assert.equal(parseServiceGuidance({ ...snapshot, internalRevision: 3 }, "projects"), null);
});

it("fails closed on a damaged notice even when it also contains an enabled getting-started guide", () => {
  for (const value of [" ", "link.example.test", "Support user@example.test", "<b>Maintenance</b>", "Work\nstarts now", "A".repeat(281)]) {
    assert.equal(parseServiceGuidance({ ...snapshot, notice: { ...snapshot.notice, message: value } }, "projects"), null);
  }
  assert.deepEqual(parseServiceGuidance({
    ...snapshot, notice: { ...snapshot.notice, title: "A".repeat(72), message: "B".repeat(280) },
  }, "projects")?.notice?.message, "B".repeat(280));
});
