import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { handleServiceGuidance } from "../../../src/server/operations/guidance-request";
import { cleanup, connections, testDatabaseUrl } from "./support";

it("serves only the current member-visible interval and next transition across real database reads", async () => {
  const { all: [db], disconnect } = connections(1);
  const id = randomUUID(), futureId = randomUUID();
  const origin = "http://127.0.0.1:51234";
  const environment: NodeJS.ProcessEnv = { NODE_ENV: "test", STAGEKEEPER_LOCAL_GUIDANCE: "1", ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin,
    HARNESS_PUBLIC_URL: origin, DATABASE_URL: testDatabaseUrl(), CI: process.env.CI, GITHUB_ACTIONS: process.env.GITHUB_ACTIONS };
  const visibleFrom = new Date("2060-12-13T14:30:00.000Z");
  const startsAt = new Date("2060-12-13T15:30:00.000Z"), endsAt = new Date("2060-12-13T16:30:00.000Z");
  let now = new Date(visibleFrom.getTime() - 1);
  let userId: string | undefined;
  const database = db.$extends({ query: { async $queryRaw({ args, query }) {
    return JSON.stringify(args).includes("clock_timestamp") ? [{ now }] : query(args);
  } } }) as unknown as PrismaClient;
  const previous = await db.serviceDisplaySetting.findUnique({ where: { key: "project_guide" } });
  try {
    const user = await db.user.create({ data: { login: randomUUID(), githubId: -Math.floor(Math.random() * 2_000_000_000), webSessionVersion: 5 } });
    userId = user.id;
    await db.serviceDisplaySetting.upsert({
      where: { key: "project_guide" },
      create: { key: "project_guide", value: "guide_on", previousValue: "guide_off", revision: 1, updatedAt: visibleFrom },
      update: { value: "guide_on", previousValue: "guide_off", revision: 1, updatedAt: visibleFrom },
    });
    await db.serviceNotice.createMany({ data: [
      { id, kind: "maintenance", surface: "both", title: "Scheduled maintenance", message: "Device and project review.",
        visibleFrom, startsAt, endsAt, createdAt: visibleFrom, createdBy: 13 },
      { id: futureId, kind: "announcement", surface: "devices", title: "Later device update", message: "Scheduled device follow up.",
        visibleFrom: endsAt, startsAt: endsAt, endsAt: new Date(endsAt.getTime() + 60_000), createdAt: visibleFrom, createdBy: 13 },
    ] });
    const authenticated = async () => ({ id: user.id, webSessionVersion: 5, restricted: false });
    const read = (surface: string, auth: Parameters<typeof handleServiceGuidance>[3] = authenticated, host = new URL(origin).host) =>
      handleServiceGuidance(database, environment, new Request(`http://localhost:51234/api/service-guidance?surface=${surface}`, { headers: { host } }), auth);

    const scheduled = await read("projects");
    assert.equal(scheduled.status, 200);
    assert.equal(scheduled.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await scheduled.json(), {
      version: 1, asOf: now.toISOString(), surface: "projects", projectGuide: true,
      nextChangeAt: visibleFrom.toISOString(), notice: null,
    });
    now = visibleFrom;
    const upcoming = await (await read("devices")).json();
    assert.deepEqual(upcoming, {
      version: 1, asOf: now.toISOString(), surface: "devices", projectGuide: false,
      nextChangeAt: startsAt.toISOString(), notice: {
        kind: "maintenance", title: "Scheduled maintenance", message: "Device and project review.", state: "upcoming",
        startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
      },
    });
    now = startsAt;
    const live = await (await read("projects")).json();
    assert.equal(live.notice.state, "live");
    assert.equal(live.nextChangeAt, endsAt.toISOString());
    await db.serviceNotice.update({ where: { id }, data: { closedAt: startsAt, closedBy: 13, closure: "ended" } });
    const closed = await (await read("devices")).json();
    assert.equal(closed.notice, null);
    assert.equal(closed.nextChangeAt, endsAt.toISOString());
    now = endsAt;
    assert.equal((await (await read("devices")).json()).notice.title, "Later device update");
    assert.equal((await (await read("projects")).json()).notice, null);

    assert.equal((await read("projects", async () => null)).status, 401);
    assert.equal((await read("projects", authenticated, "localhost:51234")).status, 404);
    await db.user.update({ where: { id: user.id }, data: { restrictedAt: now } });
    const restricted = await read("projects");
    assert.equal(restricted.status, 403);
    assert.equal(await restricted.text(), "");
    await db.user.update({ where: { id: user.id }, data: { restrictedAt: null, webSessionVersion: { increment: 1 } } });
    const stale = await read("projects");
    assert.equal(stale.status, 401);
    assert.equal(await stale.text(), "");
  } finally {
    try {
      await db.serviceNotice.deleteMany({ where: { id: { in: [id, futureId] } } });
      if (previous) await db.serviceDisplaySetting.update({ where: { key: previous.key }, data: previous });
      else await db.serviceDisplaySetting.deleteMany({ where: { key: "project_guide" } });
      await cleanup(db, userId);
    } finally {
      await disconnect();
    }
  }
});
