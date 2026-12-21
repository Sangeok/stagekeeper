import assert from "node:assert/strict";
import { it } from "node:test";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { registerOwnerTools, registerTools } from "@/server/mcp/api";
import type { RequestRateFailure } from "@/server/result";
import { createOperationObserver, type OperationSample } from "@/server/operations/observation";
import { loadIsolatedModule } from "./fixtures/load-module";

const origin = "http://127.0.0.1:39000";
const host = new URL(origin).host;
const token = "token-canary";
const sentAt = Date.parse("2026-12-13T00:00:00.000Z");
const tokenInfo = { token, clientId: "client-canary", scopes: ["agent"],
  extra: { userId: "user-canary", tokenId: "token-id-canary", delegated: false, sessionApprovals: true } };
const available = async () => ({ plan: "pro" as const, available: true as const });
const projectFor = async () => "project-id-canary";

function fixture(options: { requestLimit?: () => Promise<RequestRateFailure | null>; failAfter?: boolean; enabled?: boolean } = {}) {
  const pending: Array<() => Promise<void>> = [];
  const samples: OperationSample[] = [];
  let monotonic = 0;
  const observeOperation = createOperationObserver({
    target: () => options.enabled === false ? null : { origin, host, database: "stagekeeper_test_suite", port: 5432 },
    monotonic: () => monotonic,
    now: () => new Date(sentAt + monotonic),
    afterResponse: (callback) => { pending.push(callback); },
    recordAndCheck: async (_target, sample) => {
      samples.push(sample);
      if (options.failAfter) throw new Error("storage-canary");
    },
  });
  const mocks = {
    "mcp-handler": { createMcpHandler, withMcpAuth },
    "@/server/mcp/api": { registerOwnerTools, registerTools },
    "@/server/mcp/api.server": {
      verifyUserToken: async (_request: Request, bearer?: string) => bearer === token ? tokenInfo : undefined,
      prismaOwnerToolDeps: { projectFor, access: available, requestLimit: async () => null,
        gate: async () => ({ ok: false, reason: "gate-refusal-canary" }) },
      prismaToolDeps: { projectFor, access: available, requestLimit: options.requestLimit ?? (async () => null),
        boardList: async () => [{ key: "item-canary" }],
        pipelineNext: async () => ({ ok: false, reason: "usage-canary", code: "USAGE_LIMIT_REACHED", resetAt: "2026-12-13T06:00:00.000Z" }) },
    },
    "@/server/operations/api.server": { observeOperation },
  };
  const agent = loadIsolatedModule<typeof import("../../src/app/api/mcp/route")>("src/app/api/mcp/route.ts", mocks);
  const owner = loadIsolatedModule<typeof import("../../src/app/api/mcp/owner/route")>("src/app/api/mcp/owner/route.ts", mocks);
  return { agent, owner, pending, samples, at: (time: number) => { monotonic = time; } };
}

type Options = { version?: string; authorized?: boolean; origin?: string };

function request(path: "mcp" | "mcp/owner", method: string, params: unknown, options: Options = {}) {
  const base = options.origin ?? origin;
  return new Request(`${base}/api/${path}?ref=query-canary`, {
    method: "POST",
    headers: { host: new URL(base).host, accept: "application/json, text/event-stream", "content-type": "application/json",
      cookie: "session=cookie-canary",
      ...(options.authorized === false ? {} : { authorization: `Bearer ${token}` }),
      ...(options.version ? { "x-stagekeeper-plugin-version": options.version } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: "rpc-id-canary", method, params }),
  });
}

function tool(path: "mcp" | "mcp/owner", name: string, args: object, options?: Options) {
  return request(path, "tools/call", { name, arguments: { project: "project-canary", ...args } }, options);
}

async function readMcp(response: Response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream(?:;|$)/);
  assert.equal(response.bodyUsed, false);
  const message = (await response.text()).split("\n").find((line) => line.startsWith("data: {"));
  assert.ok(message);
  const payload = JSON.parse(message.slice(6));
  assert.equal(payload.id, "rpc-id-canary");
  return payload.result;
}

it("classifies separate interleaved MCP and owner streams only after their original response finishes", { timeout: 5000 }, async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const f = fixture({ failAfter: true, requestLimit: async () => {
    entered.resolve();
    await release.promise;
    return { ok: false, reason: "rate-reason-canary", code: "RATE_LIMITED", retryAfterSec: 17 };
  } });
  assert.equal(f.agent.GET, f.agent.POST);
  assert.equal(f.owner.GET, f.owner.POST);

  const waiting = f.agent.POST(tool("mcp", "board_list", {}, { version: "0.6.34" }));
  try {
    await entered.promise;
    const limited = await waiting;
    assert.equal(limited.headers.get("cache-control"), "no-cache, no-transform");
    assert.equal(limited.bodyUsed, false);
    assert.equal(f.pending.length, 1);
    assert.deepEqual(f.samples, []);

    f.at(8);
    const rejected = await f.owner.POST(tool("mcp/owner", "gate_approve", { key: "owner-key-canary", gate: "before-plan" },
      { version: "private-version-canary" }));
    assert.equal(f.pending.length, 2);
    assert.deepEqual(await readMcp(rejected), {
      isError: true, content: [{ type: "text", text: JSON.stringify({ error: "gate-refusal-canary" }) }],
    });
    f.at(12345);
    await f.pending[1]();
    assert.deepEqual(f.samples, [
      { area: "mcp_owner", outcome: "tool_rejected", ceilingMs: 50, pluginVersion: "unknown", elapsedMs: 0, endedAt: new Date(sentAt + 8) },
    ]);

    release.resolve();
    assert.deepEqual(await readMcp(limited), {
      isError: true, content: [{ type: "text", text: JSON.stringify({ error: "rate-reason-canary", code: "RATE_LIMITED", retryAfterSec: 17 }) }],
    });
    await f.pending[0]();
    assert.deepEqual(f.samples, [
      { area: "mcp_owner", outcome: "tool_rejected", ceilingMs: 50, pluginVersion: "unknown", elapsedMs: 0, endedAt: new Date(sentAt + 8) },
      { area: "mcp", outcome: "tool_limited", ceilingMs: 50, pluginVersion: "0.6.34", elapsedMs: 0, endedAt: new Date(sentAt) },
    ]);
    assert.doesNotMatch(JSON.stringify(f.samples), /canary/);
  } finally {
    release.resolve();
  }
});

it("keeps success payloads identical across old and new clients and bounds the declared version", async () => {
  const f = fixture();
  for (const [version, expected] of [[undefined, "unknown"], ["0.6.35", "0.6.35"], ["9.12.345", "other"], ["0.6.35-rc.1", "unknown"]] as const) {
    const response = await f.agent.POST(tool("mcp", "board_list", {}, { version }));
    assert.deepEqual(await readMcp(response), { content: [{ type: "text", text: '[{"key":"item-canary"}]' }] });

    await f.pending.shift()?.();
    assert.deepEqual(f.samples.pop(), { area: "mcp", outcome: "ok", ceilingMs: 50, pluginVersion: expected, elapsedMs: 0, endedAt: new Date(sentAt) });
  }

  const limited = await f.agent.POST(tool("mcp", "pipeline_next", {}, { version: "0.6.35" }));
  const result = await readMcp(limited);
  assert.equal(result.isError, true);
  assert.deepEqual(JSON.parse(result.content[0].text), { code: "USAGE_LIMIT_REACHED", error: "usage-canary", resetAt: "2026-12-13T06:00:00.000Z" });
  await f.pending.shift()?.();
  assert.equal(f.samples[0].outcome, "tool_limited");
  assert.equal(f.samples[0].pluginVersion, "0.6.35");
});

it("leaves SDK-managed discovery and argument failures unclassified and excludes unauthorized requests from versions", async () => {
  const f = fixture();
  const version = "0.6.35";
  const list = await f.agent.POST(request("mcp", "tools/list", {}, { version }));
  assert.ok((await readMcp(list)).tools.some((item: { name: string }) => item.name === "board_list"));

  const schemaFailure = await f.owner.POST(tool("mcp/owner", "gate_approve", {}, { version }));
  assert.equal((await readMcp(schemaFailure)).isError, true);

  const withoutHeader = await f.agent.POST(tool("mcp", "board_list", {}, { authorized: false }));
  const denied = await f.agent.POST(tool("mcp", "board_list", {}, { authorized: false, version }));
  assert.equal(denied.status, 401);
  assert.deepEqual([...denied.headers], [...withoutHeader.headers]);
  assert.equal(await denied.text(), await withoutHeader.text());

  assert.equal(f.pending.length, 4);
  for (const after of f.pending) await after();
  assert.deepEqual(f.samples.map(({ area, outcome, pluginVersion }) => [area, outcome, pluginVersion]), [
    ["mcp", "unclassified", "none"], ["mcp_owner", "unclassified", "none"], ["mcp", "denied", "none"], ["mcp", "denied", "none"],
  ]);
});

it("leaves the original streamed MCP result available when disabled or outside the configured origin", async () => {
  const off = fixture({ enabled: false });
  const differentOrigin = fixture();
  const disabled = await off.agent.POST(tool("mcp", "board_list", {}, { version: "0.6.35" }));
  const wrongOrigin = await differentOrigin.agent.POST(tool("mcp", "board_list", {}, { origin: "http://127.0.0.1:39001", version: "0.6.35" }));

  assert.deepEqual(await readMcp(disabled), await readMcp(wrongOrigin));
  assert.deepEqual(off.pending, []);
  assert.deepEqual(differentOrigin.pending, []);
});
