import assert from "node:assert/strict";
import { it } from "node:test";
import { NextRequest } from "next/server";
import { localOperationsEnabled, markMcpOutcome } from "./api";
import { localOperationsTarget } from "./environment";
import { createOperationObserver, type OperationArea, type OperationSample } from "./observation";

const origin = "http://127.0.0.1:53131";
const env: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  STAGEKEEPER_LOCAL_OPERATIONS: "1",
  ADMIN_REALM: "local",
  ADMIN_SERVICE_ORIGIN: origin,
  DATABASE_URL: "postgresql://localhost:5433/stagekeeper_test_suite",
};
const target = localOperationsTarget(env)!;
const endedAt = new Date("2026-08-12T11:12:13.432Z");

function fixture(options: Partial<Parameters<typeof createOperationObserver>[0]> = {}) {
  const queued: (() => Promise<void>)[] = [];
  const samples: OperationSample[] = [];
  const observer = createOperationObserver({
    target: () => target,
    monotonic: () => 0,
    now: () => endedAt,
    afterResponse: callback => { queued.push(callback); },
    recordAndCheck: async (_target, sample) => { samples.push(sample); },
    ...options,
  });
  async function drain() {
    await Promise.all(queued.splice(0).map(callback => callback()));
  }
  return { observer, drain, samples };
}

function request(version?: string, url = origin, host = target.host) {
  return new Request(`${url}/api/fixture?user=marker`, {
    method: "POST",
    body: "synthetic private request body",
    headers: {
      host,
      authorization: "Bearer synthetic-token",
      ...(version ? { "x-stagekeeper-plugin-version": version } : {}),
    },
  });
}

it("enables only an explicit unhosted local realm and restricted database URL", () => {
  assert.deepEqual(target, { database: "stagekeeper_test_suite", host: "127.0.0.1:53131", origin, port: 5433 });
  assert.ok(localOperationsEnabled({ ...env, ADMIN_SERVICE_ORIGIN: "http://[::1]:1234", DATABASE_URL: "postgresql://[::1]/stagekeeper_test_ci" }));
  assert.ok(localOperationsEnabled({ ...env, ADMIN_SERVICE_ORIGIN: "http://localhost:1234", DATABASE_URL: "postgres://127.0.0.1/stagekeeper_test_members" }));

  for (const override of [
    { STAGEKEEPER_LOCAL_OPERATIONS: undefined }, { STAGEKEEPER_LOCAL_OPERATIONS: "true" },
    { VERCEL: "1" }, { ADMIN_REALM: "preview" }, { ADMIN_REALM: "production" }, { VERCEL_ENV: "preview" }, { VERCEL_ENV: "production" },
    { ADMIN_SERVICE_ORIGIN: "https://127.0.0.1:53131" }, { ADMIN_SERVICE_ORIGIN: "http://127.1:53131" },
    { ADMIN_SERVICE_ORIGIN: "http://127.0.0.1:53131/" }, { ADMIN_SERVICE_ORIGIN: "http://127.0.0.1:53131?" },
    { ADMIN_SERVICE_ORIGIN: "http://127.0.0.1:53131#" }, { ADMIN_SERVICE_ORIGIN: "http://localhost" },
    { ADMIN_SERVICE_ORIGIN: "http://localhost:99999" }, { ADMIN_SERVICE_ORIGIN: "http://localhost:1234@example.invalid" },
    { DATABASE_URL: "postgresql://example.invalid/stagekeeper_test_suite" }, { DATABASE_URL: "postgresql://localhost/stagekeeper_test_prod" },
    { DATABASE_URL: "postgresql://localhost/stagekeeper_test_suite?host=example.invalid" },
    { DATABASE_URL: "postgresql://localhost/stagekeeper_test_suite?" }, { DATABASE_URL: "postgresql://localhost/stagekeeper_test_suite#" },
    { DATABASE_URL: "postgresql://localhost:0/stagekeeper_test_ci" }, { DATABASE_URL: "file:///stagekeeper_test_ci" },
  ]) assert.equal(localOperationsEnabled({ ...env, ...override }), false, JSON.stringify(override));
});

it("records one fixed classification while preserving the original request, response and first handler duration", async () => {
  const clock = [10, 60.02];
  const { observer, drain, samples } = fixture({ monotonic: () => clock.shift()! });
  const incoming = request("0.6.35");
  const original = new Response("synthetic private response body", { status: 201, headers: { "x-original": "preserved" } });
  const result = await observer("runner", incoming, () => original);
  assert.strictEqual(result, original);
  assert.equal(result.headers.get("x-original"), "preserved");
  assert.equal(incoming.bodyUsed, false);
  assert.equal(result.bodyUsed, false);
  assert.deepEqual(samples, []);
  await drain();
  assert.deepEqual(samples, [{ area: "runner", outcome: "ok", ceilingMs: 100, pluginVersion: "0.6.35", elapsedMs: 51, endedAt }]);
  assert.equal(await incoming.text(), "synthetic private request body");
  assert.equal(await result.text(), "synthetic private response body");
});

it("keeps the original response and observes NextRequest loopback normalization with the configured Host", async () => {
  for (const hostname of ["127.0.0.1", "[::1]", "localhost"]) {
    const localOrigin = `http://${hostname}:53131`;
    const local = localOperationsTarget({ ...env, ADMIN_SERVICE_ORIGIN: localOrigin })!;
    let frameworkReads = 0;
    const { observer, drain, samples } = fixture({
      target: () => local,
      frameworkHost: async () => { frameworkReads++; return local.host; },
    });
    const incoming = new NextRequest(`${localOrigin}/api/device?fixture=private`, { headers: { host: local.host } });
    assert.equal(new URL(incoming.url).origin, "http://localhost:53131");
    const original = new Response(null, { status: 403 });
    assert.strictEqual(await observer("device", incoming, () => original), original);
    assert.equal(frameworkReads, 0);
    await drain();
    assert.equal(frameworkReads, hostname === "localhost" ? 0 : 1);
    assert.deepEqual(samples, [{
      area: "device", outcome: "denied", ceilingMs: 50, pluginVersion: "none", elapsedMs: 0, endedAt,
    }]);
  }
});

it("requires an allowed framework loopback origin and an exact Host independently of forwarding headers", async () => {
  let frameworkReads = 0;
  const { observer, drain, samples } = fixture({
    frameworkHost: async () => { frameworkReads++; return target.host; },
  });
  const forwarding = {
    "x-forwarded-host": target.host,
    "x-forwarded-port": "53131",
    "x-forwarded-proto": "http",
    forwarded: `host="${target.host}";proto=http`,
  };
  const normalize = (url: string, host?: string) => new NextRequest(`${url}/api/device`, {
    headers: { ...forwarding, ...(host ? { host } : {}) },
  });
  const plain = new Request("http://localhost:53131/api/device", { headers: { ...forwarding, host: target.host } });
  Object.defineProperty(plain, "nextUrl", { value: normalize(origin, target.host).nextUrl });
  const original = new Response(null, { status: 401 });
  const rejected = [
    new Request("http://localhost:53131/api/device", { headers: { ...forwarding, host: target.host } }),
    normalize(origin, "localhost:53131"),
    normalize(origin, "127.0.0.2:53131"),
    normalize(origin, "127.0.0.1:53132"),
    normalize(origin),
    normalize("http://127.0.0.1:53132", target.host),
    normalize("https://127.0.0.1:53131", target.host),
    normalize("http://example.invalid:53131", target.host),
  ];
  for (const request of rejected) assert.strictEqual(await observer("device", request, () => original), original);
  await drain();
  assert.equal(frameworkReads, 0);
  assert.deepEqual(samples, []);

  const wrongFrameworkHost = fixture({ frameworkHost: async () => "localhost:53131" });
  assert.strictEqual(await wrongFrameworkHost.observer("device", normalize(origin, target.host), () => original), original);
  await wrongFrameworkHost.drain();
  assert.deepEqual(wrongFrameworkHost.samples, []);

  const contextless = fixture({ frameworkHost: async () => { throw new Error("No framework request context"); } });
  assert.strictEqual(await contextless.observer("device", plain, () => original), original);
  await contextless.drain();
  assert.deepEqual(contextless.samples, []);

  const disabled = fixture({
    target: () => localOperationsTarget({ ...env, STAGEKEEPER_LOCAL_OPERATIONS: "0" }),
    frameworkHost: async () => { frameworkReads++; return target.host; },
  });
  assert.strictEqual(await disabled.observer("device", normalize(origin, target.host), () => original), original);
  await disabled.drain();
  assert.equal(frameworkReads, 0);
  assert.deepEqual(disabled.samples, []);
});

it("uses the framework request context after the response when the Next request prototype crosses bundles", async () => {
  const incoming = new NextRequest(`${origin}/api/device`, { headers: { host: target.host } });
  const bundledPrototype = Object.create(Request.prototype, Object.getOwnPropertyDescriptors(NextRequest.prototype));
  Object.setPrototypeOf(incoming, bundledPrototype);
  assert.equal(incoming instanceof NextRequest, false);
  assert.equal(incoming.nextUrl.origin, "http://localhost:53131");

  let frameworkReads = 0;
  const original = new Response(null, { status: 403 });
  const { observer, drain, samples } = fixture({
    frameworkHost: async () => { frameworkReads++; return target.host; },
  });
  assert.strictEqual(await observer("device", incoming, () => original), original);
  assert.equal(frameworkReads, 0);
  assert.deepEqual(samples, []);
  await drain();
  assert.equal(frameworkReads, 1);
  assert.deepEqual(samples, [{
    area: "device", outcome: "denied", ceilingMs: 50, pluginVersion: "none", elapsedMs: 0, endedAt,
  }]);
});

it("separates HTTP status, MCP results and the version denominator", async () => {
  const { observer, drain, samples } = fixture();
  const cases: [OperationArea, number, string | undefined, Parameters<typeof markMcpOutcome>[0] | undefined, string, string][] = [
    ["runner", 500, "0.6.33", undefined, "server_error", "none"],
    ["runner", 401, "0.6.33", undefined, "denied", "none"],
    ["runner", 403, "0.6.34", undefined, "denied", "none"],
    ["runner", 429, "0.6.35", undefined, "limited", "none"],
    ["runner", 422, "0.6.33", undefined, "invalid", "none"],
    ["runner", 200, "0.6.33", undefined, "ok", "0.6.33"],
    ["runner", 200, "7.001.50", undefined, "ok", "other"],
    ["runner", 200, "0000.2.3", undefined, "ok", "unknown"],
    ["runner", 200, "0.6.34-personal", undefined, "ok", "unknown"],
    ["runner", 200, undefined, undefined, "ok", "unknown"],
    ["connect", 200, "0.6.33", "tool_rejected", "ok", "none"],
    ["mcp", 200, "0.6.34", undefined, "unclassified", "none"],
    ["mcp", 200, "0.6.34", "ok", "ok", "0.6.34"],
    ["mcp_owner", 200, "0.6.35", "tool_limited", "tool_limited", "0.6.35"],
    ["mcp_owner", 200, "0.6.35", "tool_rejected", "tool_rejected", "0.6.35"],
    ["mcp", 401, "0.6.35", "tool_rejected", "denied", "none"],
    ["mcp", 503, "0.6.35", "ok", "server_error", "none"],
    ["mcp", 302, "0.6.35", "ok", "unclassified", "none"],
  ];
  for (const [area, status, version, mark] of cases) {
    await observer(area, request(version), () => {
      if (mark) markMcpOutcome(mark);
      return new Response(null, { status });
    });
  }
  await drain();
  assert.deepEqual(samples.map(({ outcome, pluginVersion }) => [outcome, pluginVersion]), cases.map(item => item.slice(4)));
});

it("rounds into the fixed latency ceilings without recording a later stream duration", async () => {
  let timestamp = 0;
  const { observer, drain, samples } = fixture({ monotonic: () => timestamp });
  const durations = [0, 49.1, 50.1, 100.1, 250.1, 500.1, 1000.1, 2000, 2000.1, 5000.1, 10000.1, 30000.1];
  for (const duration of durations) {
    timestamp = 0;
    await observer("device", request(), () => {
      timestamp = duration;
      return new Response(null, { status: 204 });
    });
  }
  timestamp = 90_000;
  await drain();
  assert.deepEqual(samples.map(item => item.elapsedMs), durations.map(Math.ceil));
  assert.deepEqual(samples.map(item => item.ceilingMs), [50, 50, 100, 250, 500, 1000, 2000, 2000, 5000, 10000, 30000, -1]);
});

it("keeps original exceptions and responses during scheduling or storage failure", async () => {
  const originalError = new Error("synthetic private exception text");
  const originalResponse = new Response(null, { status: 204 });
  const run = () => { throw originalError; };
  const invalid = fixture({ target: () => null });
  let disabledCalls = 0;
  await assert.rejects(invalid.observer("device", request(), () => { disabledCalls++; return run(); }), error => error === originalError);
  assert.equal(disabledCalls, 1);
  await invalid.drain();
  assert.deepEqual(invalid.samples, []);

  const mismatched = fixture();
  await mismatched.observer("device", request(undefined, "http://127.0.0.1:53132"), () => originalResponse);
  await mismatched.observer("device", request(undefined, origin, "example.invalid"), () => originalResponse);
  await mismatched.drain();
  assert.deepEqual(mismatched.samples, []);

  const normal = fixture();
  await assert.rejects(normal.observer("runner", request("0.6.35"), run), error => error === originalError);
  await normal.drain();
  assert.deepEqual(normal.samples, [{ area: "runner", outcome: "exception", ceilingMs: 50, pluginVersion: "none", elapsedMs: 0, endedAt }]);

  const schedulingFails = fixture({ afterResponse: () => { throw new Error("unavailable"); } });
  await assert.rejects(schedulingFails.observer("device", request(), run), error => error === originalError);
  assert.equal(await schedulingFails.observer("device", request(), () => originalResponse), originalResponse);

  let attempts = 0;
  const storageFails = fixture({ recordAndCheck: async () => { attempts++; throw new Error("unavailable"); } });
  assert.equal(await storageFails.observer("device", request(), () => originalResponse), originalResponse);
  await storageFails.drain();
  assert.equal(attempts, 1);
});

it("reads delayed tool marks when the stream has completed and isolates concurrent requests", async () => {
  const { observer, drain, samples } = fixture();
  let releaseFirst!: () => void;
  let releaseSecond!: () => void;
  const firstMark = new Promise<void>(resolve => { releaseFirst = resolve; });
  const secondMark = new Promise<void>(resolve => { releaseSecond = resolve; });
  function stream(markAfter: Promise<void>, outcome: "tool_limited" | "tool_rejected", body: string) {
    return new Response(new ReadableStream({
      async start(controller) {
        await markAfter;
        markMcpOutcome(outcome);
        markMcpOutcome("ok");
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }));
  }

  const first = await observer("mcp", request("0.6.33"), () => stream(firstMark, "tool_limited", "first"));
  const second = await observer("mcp_owner", request("0.6.35"), () => stream(secondMark, "tool_rejected", "second"));
  releaseSecond();
  assert.equal(await second.text(), "second");
  releaseFirst();
  assert.equal(await first.text(), "first");
  await drain();
  assert.deepEqual(samples.map(sample => [sample.area, sample.outcome, sample.pluginVersion]),
    [["mcp", "tool_limited", "0.6.33"], ["mcp_owner", "tool_rejected", "0.6.35"]]);
});
