import assert from "node:assert/strict";
import { it } from "node:test";

import { hashToken, newToken } from "@/server/tokens/api";
import type { ConnectReceipt, UserTokenRecord } from "@/server/tokens/contracts";
import { clientKeyOf, makeConnectReceiveRequest, makeConnectStartRequest, makeDeviceRequest, type DeviceDeps } from "./device-connect-handler";

const ticket = { code: "KXRT-4829", secret: "plain-secret", expiresAt: "2026-12-06T09:10:00.000Z", interval: 2 };
const limited = { ok: false, reason: "Request limit reached. Retry after 30 seconds.", code: "RATE_LIMITED", retryAfterSec: 30 } as const;
const sha = (value: string) => hashToken(value);

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/connect", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
}

it("derives the client key from the first forwarded address, then the real address, then unknown", () => {
  assert.equal(clientKeyOf(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1", "x-real-ip": "198.51.100.1" })), sha("203.0.113.7"));
  assert.equal(clientKeyOf(new Headers({ "x-real-ip": "198.51.100.1" })), sha("198.51.100.1"));
  assert.equal(clientKeyOf(new Headers()), sha("unknown"));
});

it("starts a connect request with 201, no-store and the ticket, never a hash", async () => {
  const calls: unknown[] = [];
  const start = makeConnectStartRequest({ createConnectRequest: async (input) => { calls.push(input); return { ok: true, item: ticket }; } });

  const response = await start(post({ name: "studio-mac", os: "macos" }, { "x-forwarded-for": "203.0.113.7" }));

  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), ticket);
  assert.deepEqual(calls, [{ name: "studio-mac", os: "macos", clientKey: sha("203.0.113.7") }]);
});

it("answers 400 for invalid input and for a body that is not a JSON object", async () => {
  const start = makeConnectStartRequest({ createConnectRequest: async () => ({ ok: false, reason: "Enter a device name of 1 to 64 characters." }) });

  const invalid = await start(post({ name: "", os: "macos" }));
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: "Enter a device name of 1 to 64 characters." });
  for (const body of ["not json", "[]", "null"]) assert.equal((await start(post(body))).status, 400, body);
});

it("answers 429 with Retry-After when the client is rate limited", async () => {
  const start = makeConnectStartRequest({ createConnectRequest: async () => limited });

  const response = await start(post({ name: "pc", os: "linux" }));

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "30");
  assert.deepEqual(await response.json(), { error: limited.reason, code: "RATE_LIMITED", retryAfterSec: 30 });
});

it("answers receive states as 200 with no-store, carrying the token only when connected", async () => {
  const receipts: ConnectReceipt[] = [
    { state: "pending" }, { state: "denied" }, { state: "expired" }, { state: "used" },
    { state: "connected", token: "hu_token", device: { name: "studio-mac", os: "macos" } },
  ];
  for (const receipt of receipts) {
    const response = await makeConnectReceiveRequest({ receiveConnectRequest: async () => receipt })(post({ secret: "s" }));
    assert.equal(response.status, 200, receipt.state);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), receipt);
  }
});

it("answers 404 for an unknown secret and 429 SLOW_DOWN with Retry-After for a fast poll, both no-store", async () => {
  const unknown = await makeConnectReceiveRequest({ receiveConnectRequest: async () => ({ state: "unknown" }) })(post({ secret: "s" }));
  assert.equal(unknown.status, 404);
  assert.equal(unknown.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await unknown.json(), { error: "Unknown connect request." });

  const slow = await makeConnectReceiveRequest({ receiveConnectRequest: async () => ({ state: "slow-down", retryAfterSec: 1 }) })(post({ secret: "s" }));
  assert.equal(slow.status, 429);
  assert.equal(slow.headers.get("Retry-After"), "1");
  assert.equal(slow.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await slow.json(), { error: "Polling too fast. Retry later.", code: "SLOW_DOWN", retryAfterSec: 1 });
});

it("answers 400 without reading the store when the secret is missing or not a string", async () => {
  let reads = 0;
  const receive = makeConnectReceiveRequest({ receiveConnectRequest: async () => { reads++; return { state: "pending" }; } });
  for (const body of [{}, { secret: 5 }, { secret: "" }, "oops"]) {
    const response = await receive(post(body));
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  assert.equal(reads, 0);
});

const user = newToken();
const header = `Bearer ${user.plain}`;
const rootRow: UserTokenRecord = { id: "root", userId: "user-1", revokedAt: null, expiresAt: null, sessionApprovals: true, parentTokenId: null, parent: null };

function deviceSetup(row: UserTokenRecord | null, rate = false, device: Awaited<ReturnType<DeviceDeps["findConnectedDevice"]>> = { name: "studio-mac", os: "macos" }) {
  const order: string[] = [];
  const request = makeDeviceRequest({
    findUserTokenByHash: async (hash) => { order.push("token"); return hash === user.hash ? row : null; },
    recordTokenUsage: async (tokenId) => { order.push(`usage:${tokenId}`); },
    requestLimit: async (userId) => { order.push(`limit:${userId}`); return rate ? limited : null; },
    findConnectedDevice: async (tokenId) => { order.push(`device:${tokenId}`); return device; },
  });
  return { request, order };
}

it("returns the device of the root token after the account limit", async () => {
  const { request, order } = deviceSetup({ ...rootRow, id: "child", parentTokenId: "root", parent: { revokedAt: null, expiresAt: null }, sessionApprovals: false });

  const response = await request(header);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { device: { name: "studio-mac", os: "macos" } });
  assert.deepEqual(order, ["token", "usage:root", "limit:user-1", "device:root"]);
});

it("answers 401 for a missing or revoked token before the limit or any device read", async () => {
  const missing = deviceSetup(rootRow);
  const noHeader = await missing.request(null);
  assert.equal(noHeader.status, 401);
  assert.deepEqual(await noHeader.json(), { error: "user token required" });
  assert.deepEqual(missing.order, []);

  const revoked = deviceSetup({ ...rootRow, revokedAt: new Date(0) });
  const response = await revoked.request(header);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "invalid or revoked token" });
  assert.deepEqual(revoked.order, ["token"]);
});

it("answers 429 with Retry-After when the account budget is spent, without reading the device", async () => {
  const { request, order } = deviceSetup(rootRow, true);

  const response = await request(header);

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "30");
  assert.deepEqual(await response.json(), { error: limited.reason, code: "RATE_LIMITED", retryAfterSec: 30 });
  assert.deepEqual(order, ["token", "usage:root", "limit:user-1"]);
});

it("answers 404 when the root token has no device row", async () => {
  const response = await deviceSetup(rootRow, false, null).request(header);

  assert.equal(response.status, 404);
});
