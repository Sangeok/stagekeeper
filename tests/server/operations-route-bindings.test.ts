import assert from "node:assert/strict";
import { it } from "node:test";
import type { OperationArea, observeOperation } from "@/server/operations/api.server";
import { loadIsolatedModule } from "./fixtures/load-module";

const routes = [
  ["connect", "connect", "POST"],
  ["connect/receive", "connect", "POST"],
  ["device", "device", "GET"],
  ["project", "projects", "GET"],
  ["projects", "projects", "POST"],
  ["runner", "runner", "POST"],
  ["runner/credential", "runner", "POST"],
  ["runner/models", "runner", "POST"],
  ["runbook", "runbook", "POST"],
  ["templates", "templates", "GET"],
  ["mcp", "mcp", "GET", "POST"],
  ["mcp/owner", "mcp_owner", "GET", "POST"],
  ["github/connection/callback", "github", "GET"],
  ["github/connection/cancel", "github", "POST"],
  ["github/connection/disconnect", "github", "POST"],
  ["github/connection/draft", "github", "GET", "POST"],
  ["github/connection/installation", "github", "GET"],
  ["github/connection/start", "github", "POST"],
  ["github/repositories", "github", "GET"],
  ["github/webhook", "github", "POST"],
  ["polar/webhook", "polar", "POST"],
  ["cron/github-maintenance", "maintenance", "GET"],
] as const satisfies readonly [string, OperationArea, ...string[]][];

it("passes each allowed web method and its original request to exactly its declared operational area", async () => {
  const handler = async () => new Response(null, { status: 204 });
  const calls: [OperationArea, Request][] = [];
  const result = new Response(null, { status: 201 });
  const observe: typeof observeOperation = async (area, request, original) => {
    calls.push([area, request]);
    assert.equal(typeof original, "function");
    return result;
  };
  const dependencies = {
    "@/server/operations/api.server": { observeOperation: observe },
    "@/server/mcp/api.server": {},
    "@/server/mcp/api": {},
    "@/server/rest/api.server": {},
    "@/server/rest/api": {},
    "@/server/pipeline/api": {},
    "@/server/account/api.server": {},
    "@/server/billing/api.server": {},
    "@/server/github/api.server": {},
    "@/server/public-url": {},
    "@/fsd/shared/routes/project": {},
    "@harness/shared/execution/model-selection.mjs": {},
    "node:crypto": {},
    "mcp-handler": { createMcpHandler: () => handler, withMcpAuth: () => handler },
    "../request": {},
    "../../request": {},
  };

  for (const [path, area, ...methods] of routes) {
    const exports = loadIsolatedModule<Record<string, (request: Request) => Promise<Response>>>(`src/app/api/${path}/route.ts`, dependencies);
    assert.deepEqual(Object.keys(exports).filter(key => /^[A-Z]+$/.test(key)).sort(), [...methods], path);
    for (const method of methods) {
      const request = new Request(`http://127.0.0.1:3000/api/${path}?ignored=fixture`, { method });
      assert.equal(await exports[method](request), result, `${method} ${path}`);
      assert.deepEqual(calls.splice(0), [[area, request]], `${method} ${path}`);
    }
  }
});
