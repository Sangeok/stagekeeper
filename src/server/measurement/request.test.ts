import assert from "node:assert/strict";
import { it } from "node:test";
import { localUsageTarget } from "./environment";
import { createUsageEventHandler } from "./request";
import type { UsageEvent } from "./events";

const server = { database: "stagekeeper_test_suite", origin: "http://127.0.0.1:51432", host: "127.0.0.1:51432" };
const env = {
  STAGEKEEPER_LOCAL_USAGE: "1", ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: server.origin,
  DATABASE_URL: "postgresql://localhost/stagekeeper_test_suite",
};
const start = Date.parse("2026-12-12T15:00:00Z");
const event = {
  version: 1, actor: "browser", eventId: "f560cd16-b9c9-40d8-bd31-4b7d28af355c", occurredAt: new Date(start).toISOString(),
  name: "page_viewed", screen: "home", detail: "direct",
};

function request(body: BodyInit = JSON.stringify(event), extraHeaders: HeadersInit = {}, query = "") {
  const headers = new Headers({ Origin: server.origin, Host: server.host, "Content-Type": "application/json" });
  new Headers(extraHeaders).forEach((value, key) => headers.set(key, value));
  const init = { method: "POST", body, headers, duplex: "half" };
  return new Request(server.origin + "/api/usage-events" + query, init);
}

function harness() {
  const observed: UsageEvent[] = [];
  let target: typeof server | null = server;
  let now = start;
  let outcome: "ok" | "mismatch" | "failed" = "ok";
  const handle = createUsageEventHandler({
    target: () => target,
    now: () => now,
    store: async (database, input) => {
      assert.equal(database, server.database);
      observed.push(input);
      if (outcome === "failed") throw new Error("private fixture input");
      return outcome !== "mismatch";
    },
  });
  return {
    handle, observed,
    off: () => { target = null; },
    advance: (milliseconds: number) => { now += milliseconds; },
    result: (value: typeof outcome) => { outcome = value; },
  };
}

async function assertUnreadableBodyResponse(response: Response) {
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(await response.text(), "");
}

it("requires the opt-in switch, local realm, an explicit loopback origin and one of the three synthetic database names", () => {
  assert.deepEqual(localUsageTarget(env), server);
  assert.equal(localUsageTarget({ ...env, ADMIN_SERVICE_ORIGIN: "http://localhost:58022" })?.host, "localhost:58022");
  for (const database of ["stagekeeper_test_ci", "stagekeeper_test_members"]) {
    assert.equal(localUsageTarget({ ...env, DATABASE_URL: "postgres://127.0.0.1/" + database })?.database, database);
  }
  for (const invalid of [
    { STAGEKEEPER_LOCAL_USAGE: undefined }, { STAGEKEEPER_LOCAL_USAGE: "true" }, { ADMIN_REALM: "preview" },
    { VERCEL_ENV: "production" }, { ADMIN_SERVICE_ORIGIN: undefined }, { ADMIN_SERVICE_ORIGIN: "http://localhost" },
    { ADMIN_SERVICE_ORIGIN: "http://localhost:65536" }, { ADMIN_SERVICE_ORIGIN: "http://localhost:5432/" },
    { ADMIN_SERVICE_ORIGIN: "https://localhost:5432" }, { ADMIN_SERVICE_ORIGIN: "http://localhost:5432@example.invalid" },
    { DATABASE_URL: "postgresql://example.invalid/stagekeeper_test_suite" }, { DATABASE_URL: "postgres://localhost/stagekeeper_test_unknown" },
    { DATABASE_URL: "postgres://localhost/stagekeeper_test_ci?host=example.invalid" },
    { DATABASE_URL: "postgres://localhost/stagekeeper_test_ci?PoRt=62740" },
  ]) assert.equal(localUsageTarget({ ...env, ...invalid }), null);
});

it("keeps the disabled endpoint empty and checks the exact origin and host before touching storage", async () => {
  const { handle, off, observed } = harness();
  const foreignHeaders: HeadersInit[] = [
    { Origin: "" }, { Origin: "https://example.invalid" }, { Origin: "http://localhost:51432" },
    { Host: "127.0.0.1:51431" }, { Host: "localhost:51432" },
    { Host: "example.invalid", "X-Forwarded-Host": server.host },
  ];
  for (const headers of foreignHeaders) assert.equal((await handle(request(undefined, headers))).status, 403);
  assert.equal((await handle(request(undefined, {}, "?ref=fixture"))).status, 400);
  off();
  const disabled = await handle(request("malformed", { Origin: "https://example.invalid", "Content-Length": "8192" }));
  assert.equal(disabled.status, 404);
  assert.equal(disabled.headers.get("Cache-Control"), "no-store");
  assert.equal(await disabled.text(), "");
  assert.deepEqual(observed, []);
});

it("accepts only the defined dimensions and visible seconds and checks the exact time boundaries", async () => {
  const { handle, observed } = harness();
  const valid = [
    event,
    { ...event, screen: "docs", name: "navigation_taken", detail: "home" },
    { ...event, name: "action_clicked", detail: "sign_in" },
    { ...event, name: "setup_attempted", detail: "connect" },
    { ...event, name: "visible_interval", detail: "visible", seconds: 1 },
    { ...event, name: "visible_interval", detail: "visible", seconds: 1800 },
    { ...event, occurredAt: new Date(start + 300_000).toISOString() },
    { ...event, occurredAt: new Date(start - 86_400_000 + 1).toISOString() },
  ];
  for (const body of valid) assert.equal((await handle(request(JSON.stringify(body)))).status, 204);
  for (const body of [
    { ...event, version: "1" }, { ...event, actor: "automation" }, { ...event, userId: "fixture" },
    { ...event, url: "https://example.invalid/private" }, { ...event, screen: "/projects/example" },
    { ...event, detail: "https://example.invalid" }, { ...event, name: "unrecognized" },
    { ...event, name: "navigation_taken", detail: "home" }, { ...event, seconds: 1 },
    { ...event, name: "visible_interval", detail: "visible" },
    { ...event, name: "visible_interval", detail: "visible", seconds: 0 },
    { ...event, name: "visible_interval", detail: "visible", seconds: 1801 },
    { ...event, name: "visible_interval", detail: "visible", seconds: 1.5 },
    { ...event, name: "visible_interval", detail: "visible", seconds: "1" },
    { ...event, eventId: "f560cd16-b9c9-70d8-bd31-4b7d28af355c" },
    { ...event, occurredAt: new Date(start + 300_001).toISOString() },
    { ...event, occurredAt: new Date(start - 86_400_000).toISOString() },
    { ...event, occurredAt: "2026-12-13T00:00:00+09:00" },
    { ...event, occurredAt: "2026-11-31T15:00:00Z" },
    [event], null,
  ]) assert.equal((await handle(request(JSON.stringify(body)))).status, 400);
  assert.deepEqual(observed, valid);
});

it("limits both declared and streamed size and accepts a complete JSON body at 2 KiB", async () => {
  const { handle, observed } = harness();
  const sample = JSON.stringify(event);
  assert.equal((await handle(request(sample, { "Content-Length": "2049" }))).status, 413);
  const streamed = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(sample));
      controller.enqueue(encoder.encode(" ".repeat(2049 - sample.length)));
      controller.close();
    },
  });
  assert.equal((await handle(request(streamed, { "Content-Length": "2" }))).status, 413);
  assert.equal((await handle(request(sample, { "Content-Length": "invalid" }))).status, 400);
  assert.equal((await handle(request(sample, { "Content-Type": "text/plain" }))).status, 400);
  assert.equal((await handle(request(new Uint8Array([0xff])))).status, 400);
  assert.equal((await handle(request(sample + sample))).status, 400);
  assert.equal((await handle(request(sample.padEnd(2048), { "Content-Length": "2048" }))).status, 204);
  assert.deepEqual(observed, [event]);
});

it("rejects a body held by another reader and leaves the reader and its bytes intact", async () => {
  const { handle, observed } = harness();
  const occupied = request();
  const body = occupied.body;
  assert.ok(body);
  const owner = body.getReader();
  try {
    await assertUnreadableBodyResponse(await handle(occupied));
    assert.deepEqual(observed, []);
    assert.equal(occupied.bodyUsed, false);
    assert.equal(body.locked, true);
    assert.deepEqual(await owner.read(), {
      done: false,
      value: new TextEncoder().encode(JSON.stringify(event)),
    });
    assert.equal((await owner.read()).done, true);
  } finally {
    owner.releaseLock();
  }
  assert.equal((await handle(request())).status, 204);
  assert.deepEqual(observed, [event]);
});

it("rejects a consumed body even after its reader has released it", async () => {
  const { handle, observed } = harness();
  const consumed = request();
  const body = consumed.body;
  assert.ok(body);
  const reader = body.getReader();
  try {
    assert.equal(new TextDecoder().decode((await reader.read()).value), JSON.stringify(event));
    assert.equal((await reader.read()).done, true);
  } finally {
    reader.releaseLock();
  }
  assert.equal(consumed.bodyUsed, true);
  assert.equal(body.locked, false);

  await assertUnreadableBodyResponse(await handle(consumed));

  assert.deepEqual(observed, []);
  assert.equal(body.locked, false);
  assert.equal((await handle(request())).status, 204);
  assert.deepEqual(observed, [event]);
});

it("returns an empty 400 when acquiring a reader throws and preserves the unread body", async (t) => {
  const { handle, observed } = harness();
  const unavailable = request();
  const body = unavailable.body;
  assert.ok(body);
  const getReader = t.mock.method(body, "getReader", () => {
    throw new TypeError("private fixture input");
  }, { times: 1 });

  await assertUnreadableBodyResponse(await handle(unavailable));

  assert.equal(getReader.mock.callCount(), 1);
  assert.deepEqual(observed, []);
  assert.equal(unavailable.bodyUsed, false);
  assert.equal(body.locked, false);
  assert.equal(await unavailable.text(), JSON.stringify(event));
  assert.equal((await handle(request())).status, 204);
  assert.deepEqual(observed, [event]);
});

it("rejects a body that fails during an asynchronous read and releases its reader", async () => {
  const { handle, observed } = harness();
  const bytes = new TextEncoder().encode(JSON.stringify(event));
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      pulls++;
      if (pulls === 1) {
        controller.enqueue(bytes);
        return;
      }
      await Promise.resolve();
      controller.error(new Error("private fixture input"));
    },
  }, { highWaterMark: 0 });

  await assertUnreadableBodyResponse(await handle(request(body)));

  assert.equal(pulls, 2);
  assert.equal(body.locked, false);
  assert.deepEqual(observed, []);
  assert.equal((await handle(request())).status, 204);
  assert.deepEqual(observed, [event]);
});

it("rate limits a shared intake window across variations in caller headers and resets after one minute", async () => {
  const { handle, observed, advance } = harness();
  const statuses = await Promise.all(Array.from({ length: 122 }, async (_, index) =>
    (await handle(request(undefined, { "X-Forwarded-For": "127.0.0." + (index + 1) }))).status));
  assert.equal(statuses.filter(status => status === 204).length, 120);
  assert.equal(statuses.filter(status => status === 429).length, 2);
  assert.equal(observed.length, 120);
  advance(59_999);
  assert.equal((await handle(request())).status, 429);
  advance(1);
  assert.equal((await handle(request())).status, 204);
});

it("does not expose the storage error or write to the wrong database", async () => {
  const { handle, result } = harness();
  result("mismatch");
  assert.equal((await handle(request())).status, 404);
  result("failed");
  const failed = await handle(request());
  assert.equal(failed.status, 503);
  assert.equal(await failed.text(), "");
});
