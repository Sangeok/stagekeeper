import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { DEFAULT_SERVER, resolveConnection } from "./connection.mjs";
import { storeConnection } from "./device-store.mjs";

const STORED = "hu_" + "s".repeat(43);
const ENVIRONMENT = "hu_" + "e".repeat(43);
const DELEGATION = { HARNESS_BINDING_TOKEN_HASH: "b".repeat(64) };
const STORE = { token: STORED, server: "https://stored.example" };
const EMPTY = { token: null, server: null };
const tokenOf = ({ token, tokenSource }) => ({ token, tokenSource });

it("prefers the stored token to one left in the environment, then falls back to the environment", () => {
  assert.deepEqual(tokenOf(resolveConnection({ env: { HARNESS_TOKEN: ENVIRONMENT }, stored: STORE })), { token: STORED, tokenSource: "store" });
  assert.deepEqual(tokenOf(resolveConnection({ env: { HARNESS_TOKEN: ENVIRONMENT }, stored: EMPTY })), { token: ENVIRONMENT, tokenSource: "env" });
  assert.deepEqual(tokenOf(resolveConnection({ env: { HARNESS_TOKEN: "" }, stored: EMPTY })), { token: null, tokenSource: null });
});

it("gives a delegated runner child only its own environment, whatever the store holds", () => {
  assert.deepEqual(resolveConnection({ env: { ...DELEGATION, HARNESS_TOKEN: ENVIRONMENT, HARNESS_SERVER: "https://runner.example" }, stored: STORE }),
    { token: ENVIRONMENT, tokenSource: "env", server: "https://runner.example", serverSource: "env" });
  assert.deepEqual(resolveConnection({ env: DELEGATION, stored: STORE }), { token: null, tokenSource: null, server: DEFAULT_SERVER, serverSource: "default" });
  assert.deepEqual(tokenOf(resolveConnection({ env: { ...DELEGATION, HARNESS_TOKEN: STORED }, stored: STORE })), { token: STORED, tokenSource: "env" });
});

it("orders the server as flag, environment, store, recovered MCP entry, then https://stagekeeper.dev", () => {
  const env = { HARNESS_SERVER: "https://env.example" }, mcpServer = "https://mcp.example";
  const cases = [
    [{ server: "https://flag.example", env, stored: STORE, mcpServer }, ["https://flag.example", "flag"]],
    [{ env, stored: STORE, mcpServer }, ["https://env.example", "env"]],
    [{ env: { HARNESS_SERVER: " " }, stored: STORE, mcpServer }, ["https://stored.example", "store"]],
    [{ env: {}, stored: EMPTY, mcpServer }, ["https://mcp.example", "mcp"]],
    [{ env: {}, stored: EMPTY }, ["https://stagekeeper.dev", "default"]],
  ];
  for (const [input, expected] of cases) {
    const { server, serverSource } = resolveConnection(input);
    assert.deepEqual([server, serverSource], expected);
  }
});

it("sends the stored token only to the server it was stored with, and otherwise the environment's token or none", () => {
  const store = { token: STORED, server: "https://stagekeeper.dev" }, local = "http://localhost:3000";
  assert.deepEqual(resolveConnection({ env: { HARNESS_SERVER: local, HARNESS_TOKEN: ENVIRONMENT }, stored: store }),
    { token: ENVIRONMENT, tokenSource: "env", server: local, serverSource: "env" });
  assert.deepEqual(resolveConnection({ env: { HARNESS_SERVER: local }, stored: store }),
    { token: null, tokenSource: null, server: local, serverSource: "env" });
  assert.deepEqual(resolveConnection({ env: { HARNESS_SERVER: local, HARNESS_TOKEN: STORED }, stored: store }),
    { token: null, tokenSource: null, server: local, serverSource: "env" });
  for (const server of ["https://stagekeeper.dev/", "https://STAGEKEEPER.dev:443", "https://stagekeeper.dev/api/mcp"]) {
    assert.deepEqual(tokenOf(resolveConnection({ server, env: { HARNESS_TOKEN: ENVIRONMENT }, stored: store })), { token: STORED, tokenSource: "store" }, server);
  }
  for (const server of ["https://stagekeeper.dev/other", "http://stagekeeper.dev", "not a url"]) {
    assert.deepEqual(tokenOf(resolveConnection({ server, env: { HARNESS_TOKEN: ENVIRONMENT }, stored: store })), { token: ENVIRONMENT, tokenSource: "env" }, server);
  }
});

it("keeps a stored token without a stored server away from the default server unless the store names it", () => {
  assert.deepEqual(resolveConnection({ env: {}, stored: { token: STORED, server: null } }),
    { token: null, tokenSource: null, server: DEFAULT_SERVER, serverSource: "default" });
  assert.deepEqual(tokenOf(resolveConnection({ env: { HARNESS_TOKEN: ENVIRONMENT }, stored: { token: STORED, server: null } })), { token: ENVIRONMENT, tokenSource: "env" });
  assert.deepEqual(tokenOf(resolveConnection({ env: { HARNESS_TOKEN: STORED }, stored: { token: STORED, server: null } })), { token: null, tokenSource: null });
  assert.deepEqual(resolveConnection({ env: {}, stored: { token: STORED, server: DEFAULT_SERVER } }),
    { token: STORED, tokenSource: "store", server: DEFAULT_SERVER, serverSource: "store" });
});

it("reads the store under HOME by default, and not at all in a delegated child", { skip: process.platform === "win32" ? "Windows keeps the store in the registry" : false }, t => {
  const home = mkdtempSync(path.join(realpathSync.native(tmpdir()), "connection-test-")), previous = process.env.HOME;
  t.after(() => { if (previous === undefined) delete process.env.HOME; else process.env.HOME = previous; rmSync(home, { recursive: true, force: true }); });
  storeConnection(STORE, { home, shell: "" });
  process.env.HOME = home;

  assert.deepEqual(resolveConnection({ env: { HARNESS_TOKEN: ENVIRONMENT } }), { token: STORED, tokenSource: "store", server: "https://stored.example", serverSource: "store" });
  assert.deepEqual(resolveConnection({ env: { ...DELEGATION, HARNESS_TOKEN: ENVIRONMENT } }), { token: ENVIRONMENT, tokenSource: "env", server: DEFAULT_SERVER, serverSource: "default" });
});
