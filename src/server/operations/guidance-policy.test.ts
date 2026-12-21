import assert from "node:assert/strict";
import { it } from "node:test";
import {
  guidanceSwitch, isServiceDisplayValue, isServiceNoticeText, overlappingNoticeSurfaces, readServiceDisplaySettingIn, serviceNoticeStateAt, serviceNoticeWindow,
} from "./api";

const now = new Date("2026-12-13T14:30:00.000Z");
const hour = 60 * 60_000;
const after = (ms: number) => new Date(now.getTime() + ms);

it("shares the six notice states and half-open visibility edges including closure precedence", () => {
  const item = { visibleFrom: now, startsAt: after(hour), endsAt: after(2 * hour), closure: null };
  assert.deepEqual([
    serviceNoticeStateAt(item, after(-1)),
    serviceNoticeStateAt(item, now),
    serviceNoticeStateAt(item, item.startsAt),
    serviceNoticeStateAt(item, item.endsAt),
    serviceNoticeStateAt({ ...item, closure: "cancelled" }, item.endsAt),
    serviceNoticeStateAt({ ...item, closure: "ended" }, item.endsAt),
  ], ["scheduled", "upcoming", "live", "expired", "cancelled", "ended"]);
  assert.deepEqual(overlappingNoticeSurfaces("projects"), ["projects", "both"]);
  assert.deepEqual(overlappingNoticeSurfaces("devices"), ["devices", "both"]);
  assert.deepEqual(overlappingNoticeSurfaces("both"), ["projects", "devices", "both"]);
});

it("fixes maintenance lead on creation, caps immediate visibility at approval and rejects an invalid interval", () => {
  const maintenance = { kind: "maintenance", startsAt: after(2 * hour), endsAt: after(4 * hour) } as const;
  assert.deepEqual(serviceNoticeWindow(maintenance, "lead_1h", now), { visibleFrom: after(hour), startsAt: maintenance.startsAt, endsAt: maintenance.endsAt });
  assert.deepEqual(serviceNoticeWindow(maintenance, "lead_24h", now), { visibleFrom: now, startsAt: maintenance.startsAt, endsAt: maintenance.endsAt });
  assert.deepEqual(serviceNoticeWindow({ ...maintenance, kind: "announcement" }, "lead_24h", now), {
    visibleFrom: maintenance.startsAt, startsAt: maintenance.startsAt, endsAt: maintenance.endsAt,
  });
  assert.deepEqual(serviceNoticeWindow({ ...maintenance, startsAt: null }, "lead_24h", now), { visibleFrom: now, startsAt: now, endsAt: maintenance.endsAt });
  for (const input of [
    { ...maintenance, startsAt: now },
    { ...maintenance, endsAt: maintenance.startsAt },
    { ...maintenance, endsAt: after(30 * 24 * hour + 1) },
    { ...maintenance, endsAt: new Date(NaN) },
  ]) assert.equal(serviceNoticeWindow(input, "lead_1h", now), null);
  assert.ok(serviceNoticeWindow({ ...maintenance, endsAt: after(30 * 24 * hour) }, "lead_1h", now));
});

it("keeps absent setting defaults distinct from a persisted change and refuses malformed stored settings", async () => {
  const db = (row: unknown) => ({ serviceDisplaySetting: { findUnique: async () => row } }) as unknown as Parameters<typeof readServiceDisplaySettingIn>[0];
  assert.deepEqual(await readServiceDisplaySettingIn(db(null), "project_guide"), {
    key: "project_guide", defaultValue: "guide_off", value: "guide_off", previousValue: null, revision: 0, updatedAt: null,
  });
  assert.deepEqual(await readServiceDisplaySettingIn(db(null), "maintenance_lead"), {
    key: "maintenance_lead", defaultValue: "lead_at_start", value: "lead_at_start", previousValue: null, revision: 0, updatedAt: null,
  });
  const persisted = { value: "lead_1h", previousValue: "lead_at_start", revision: 1, updatedAt: now };
  assert.deepEqual(await readServiceDisplaySettingIn(db(persisted), "maintenance_lead"), {
    key: "maintenance_lead", defaultValue: "lead_at_start", ...persisted,
  });
  for (const row of [{ ...persisted, value: "guide_on" }, { ...persisted, previousValue: "lead_1h" }, { ...persisted, revision: 0 },
    { ...persisted, updatedAt: new Date(NaN) }]) {
    await assert.rejects(readServiceDisplaySettingIn(db(row), "maintenance_lead"), /Invalid service display setting/);
  }
  assert.equal(isServiceDisplayValue("project_guide", "lead_1h"), false);
  assert.equal(isServiceDisplayValue("other", "lead_1h"), false);
});

it("allows one-line English copy and rejects links, domain names, markdown destinations and control text", () => {
  assert.equal(isServiceNoticeText("Scheduled work (phase 2) - We'll return soon.", 72), true);
  for (const text of ["example.test", "Please visit 127.0.0.1", "https://example.test", "a@example.test", "[check](/foo)", "<b>Update</b>",
    "Read /docs", " Échange", " Update", "Update\nnow", "100", "a".repeat(73)]) assert.equal(isServiceNoticeText(text, 72), false);
});

it("only enables the explicit dedicated switch with matching canonical HTTP service and fixed database", () => {
  const origin = "http://127.0.0.1:51234";
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", STAGEKEEPER_LOCAL_GUIDANCE: "1", ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin,
    DATABASE_URL: "postgresql://localhost:5432/stagekeeper_test_suite", HARNESS_PUBLIC_URL: origin };
  assert.equal(guidanceSwitch(env), true);
  assert.equal(guidanceSwitch({ ...env, HARNESS_PUBLIC_URL: origin + "/" }), true);
  for (const overrides of [
    { STAGEKEEPER_LOCAL_GUIDANCE: undefined, STAGEKEEPER_LOCAL_OPERATIONS: "1" }, { VERCEL: "0" }, { VERCEL_ENV: "preview" },
    { ADMIN_REALM: "production" }, { HARNESS_PUBLIC_URL: "http://localhost:51234" }, { HARNESS_PUBLIC_URL: origin + "/projects" },
    { ADMIN_SERVICE_ORIGIN: "http://127.0.0.2:51234" }, { ADMIN_SERVICE_ORIGIN: "https://127.0.0.1:51234" },
    { DATABASE_URL: "postgresql://localhost:5432/stagekeeper_test_arbitrary" },
    { DATABASE_URL: "postgresql://localhost:5432/stagekeeper_test_suite?host=external.test" },
    { DATABASE_URL: "postgresql://example.test:5432/stagekeeper_test_suite" },
  ]) assert.equal(guidanceSwitch({ ...env, ...overrides }), false);
});
