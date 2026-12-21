import assert from "node:assert/strict";
import { it } from "node:test";
import { canShowServiceGuidance, handleServiceGuidance } from "./guidance-request";

const origin = "http://127.0.0.1:53123";
const env: NodeJS.ProcessEnv = { NODE_ENV: "test", STAGEKEEPER_LOCAL_GUIDANCE: "1", ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin, HARNESS_PUBLIC_URL: origin,
  DATABASE_URL: "postgresql://127.0.0.1:5432/stagekeeper_test_suite" };
const now = new Date("2026-12-13T00:00:00Z");
const after = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
const member = { id: "member", webSessionVersion: 4, restricted: false };

function fixture(options: { enabled?: boolean; blockedDb?: boolean; member?: typeof member | null; restrictedAt?: Date; accountVersion?: number } = {}) {
  const hits: string[] = [];
  const tx = {
    user: { findUnique: async ({ where }: { where: { id: string } }) => {
      hits.push(`account:${where.id}`);
      return { restrictedAt: options.restrictedAt ?? null, webSessionVersion: options.accountVersion ?? 4 };
    } },
    $queryRaw: async () => [{ now }],
    serviceNotice: {
      findMany: async ({ where }: { where: { surface: { in: string[] } } }) => {
        hits.push("visible");
        return where.surface.in.includes("projects") ? [{
          kind: "announcement", title: "Service update", message: "We are checking delivery.",
          visibleFrom: now, startsAt: now, endsAt: after(20), closure: null, hiddenAdminMetadata: "invalid-private",
        }] : [];
      },
      findFirst: async ({ select }: { select: Record<string, boolean> }) => {
        assert.deepEqual(select, { visibleFrom: true });
        hits.push("schedule");
        return { visibleFrom: after(40) };
      },
    },
    serviceDisplaySetting: {
      findUnique: async () => {
        hits.push("setting");
        return { value: "guide_on", previousValue: "guide_off", revision: 1, updatedAt: now };
      },
    },
  };
  const db = {
    $queryRaw: async () => { hits.push("identity"); return [{ name: "stagekeeper_test_suite", host: "127.0.0.1", port: options.blockedDb ? 5433 : 5432 }]; },
    $transaction: async (work: (db: typeof tx) => Promise<Response>) => work(tx),
  } as unknown as Parameters<typeof handleServiceGuidance>[0];
  const authenticate = async () => { hits.push("auth"); return options.member === undefined ? member : options.member; };
  const config = { ...env, STAGEKEEPER_LOCAL_GUIDANCE: options.enabled === false ? "" : "1" };
  const request = (path: string, headers: HeadersInit = {}, requestOrigin = origin, method = "GET") =>
    handleServiceGuidance(db, config, new Request(`${requestOrigin}${path}`, { method, headers: { host: new URL(origin).host, ...headers } }), authenticate);
  return { request, hits, db, config };
}

it("serves GET only and allows the framework's localhost URL while verifying the actual Host and same-origin policy", async () => {
  const f = fixture();
  const path = "/api/service-guidance?surface=projects";
  const valid = await f.request(path, { origin }, "http://localhost:53123");
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await valid.json(), {
    version: 1, asOf: now.toISOString(), surface: "projects", projectGuide: true, nextChangeAt: after(20).toISOString(),
    notice: { kind: "announcement", title: "Service update", message: "We are checking delivery.", state: "live", startsAt: now.toISOString(), endsAt: after(20).toISOString() },
  });
  assert.deepEqual(f.hits, ["identity", "auth", "account:member", "visible", "setting"]);
  for (const [headers, requestOrigin] of [
    [{ host: "localhost:53123" }, origin], [{ origin: "http://localhost:53123" }, origin],
    [{ "x-forwarded-host": "remote.test" }, origin], [{ "x-forwarded-proto": "https" }, origin],
    [{ "sec-fetch-site": "cross-site" }, origin], [{}, "https://127.0.0.1:53123"], [{}, "http://remote.test:53123"], [{}, "http://localhost:53124"],
  ] as const) {
    const refused = await f.request(path, headers, requestOrigin);
    assert.equal(refused.status, 404);
    assert.equal(await refused.text(), "");
  }
  assert.equal((await f.request(path, {}, origin, "POST")).status, 405);
  assert.equal((await f.request("/api/service-guidance/other?surface=projects")).status, 404);
  for (const query of ["", "?surface=both", "?surface=projects&surface=projects", "?surface=projects&id=someone"]) {
    const refused = await f.request("/api/service-guidance" + query);
    assert.equal(refused.status, 400);
    assert.equal(await refused.text(), "");
  }
  assert.deepEqual(f.hits, ["identity", "auth", "account:member", "visible", "setting"]);
});

it("uses the next transition without fetching future text or a project setting for the Devices surface", async () => {
  const f = fixture();
  const response = await f.request("/api/service-guidance?surface=devices");
  assert.deepEqual(await response.json(), {
    version: 1, asOf: now.toISOString(), surface: "devices", projectGuide: false, nextChangeAt: after(40).toISOString(), notice: null,
  });
  assert.deepEqual(f.hits, ["identity", "auth", "account:member", "visible", "schedule"]);
});

it("denies untrusted database, disabled switch, anonymous, restricted and ended sessions before any notice reads", async () => {
  for (const [options, status, hits] of [
    [{ enabled: false }, 404, []],
    [{ blockedDb: true }, 404, ["identity"]],
    [{ member: null }, 401, ["identity", "auth"]],
    [{ member: { ...member, restricted: true } }, 403, ["identity", "auth"]],
    [{ restrictedAt: now }, 403, ["identity", "auth", "account:member"]],
    [{ accountVersion: 7 }, 401, ["identity", "auth", "account:member"]],
  ] as const) {
    const f = fixture(options);
    const response = await f.request("/api/service-guidance?surface=projects");
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(await response.text(), "");
    assert.deepEqual(f.hits, hits);
  }
});

it("does not look at page headers or the database when disabled and withholds a failed or late startup check", async () => {
  const off = fixture({ enabled: false });
  assert.equal(await canShowServiceGuidance(off.db, off.config, async () => { throw new Error("header reading disabled"); }), false);
  assert.deepEqual(off.hits, []);
  const on = fixture();
  const headers = async () => new Headers({ host: new URL(origin).host });
  assert.equal(await canShowServiceGuidance(on.db, on.config, headers), true);
  const failed = { ...on.db, $queryRaw: async () => { throw new Error("unavailable"); } } as unknown as typeof on.db;
  assert.equal(await canShowServiceGuidance(failed, on.config, headers), false);
  const late = { ...on.db, $queryRaw: () => new Promise(() => {}) } as typeof on.db;
  assert.equal(await canShowServiceGuidance(late, on.config, headers), false);
});
