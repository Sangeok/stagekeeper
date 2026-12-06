import { createHash } from "node:crypto";
import type { ConnectedDevice, ConnectReceipt, ConnectTicket, TokenUsageRecorder, UserTokenRecord } from "@/server/tokens/contracts";
import type { RequestRateFailure } from "@/server/result";
import { restFailureResponse } from "./response";
import { resolveUserScope } from "./scope";

const NO_STORE = { "Cache-Control": "no-store" };

export type ConnectStartDeps = {
  createConnectRequest(input: { name: string; os: string; clientKey: string }, at: Date): Promise<{ ok: true; item: ConnectTicket } | { ok: false; reason: string; code?: never } | RequestRateFailure>;
};

export type ConnectReceiveDeps = {
  receiveConnectRequest(input: { secret: string }, at: Date): Promise<ConnectReceipt>;
};

export type DeviceDeps = {
  findUserTokenByHash(hash: string): Promise<UserTokenRecord | null>;
  recordTokenUsage?: TokenUsageRecorder;
  requestLimit(userId: string): Promise<RequestRateFailure | null>;
  findConnectedDevice(tokenId: string): Promise<ConnectedDevice | null>;
};

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function clientKeyOf(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const address = forwarded || headers.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(address).digest("hex");
}

export function makeConnectStartRequest(deps: ConnectStartDeps): (request: Request) => Promise<Response> {
  return async function connectStartRequest(request) {
    const body = await bodyOf(request);
    if (!body) return Response.json({ error: "Send a JSON body with name and os." }, { status: 400 });
    const created = await deps.createConnectRequest({ name: body.name as string, os: body.os as string, clientKey: clientKeyOf(request.headers) }, new Date());
    if (created.ok) return Response.json(created.item, { status: 201, headers: NO_STORE });
    if (created.code === "RATE_LIMITED") return restFailureResponse({ ...created, status: 429 as const });
    return Response.json({ error: created.reason }, { status: 400 });
  };
}

export function makeConnectReceiveRequest(deps: ConnectReceiveDeps): (request: Request) => Promise<Response> {
  return async function connectReceiveRequest(request) {
    const body = await bodyOf(request);
    if (!body || typeof body.secret !== "string" || !body.secret) {
      return Response.json({ error: "Send a JSON body with secret." }, { status: 400, headers: NO_STORE });
    }
    const receipt = await deps.receiveConnectRequest({ secret: body.secret }, new Date());
    if (receipt.state === "unknown") return Response.json({ error: "Unknown connect request." }, { status: 404, headers: NO_STORE });
    if (receipt.state === "slow-down") {
      return Response.json(
        { error: "Polling too fast. Retry later.", code: "SLOW_DOWN", retryAfterSec: receipt.retryAfterSec },
        { status: 429, headers: { ...NO_STORE, "Retry-After": String(receipt.retryAfterSec) } },
      );
    }
    return Response.json(receipt, { headers: NO_STORE });
  };
}

export function makeDeviceRequest(deps: DeviceDeps): (authorizationHeader: string | null) => Promise<Response> {
  return async function deviceRequest(authorizationHeader) {
    const scope = await resolveUserScope(deps.findUserTokenByHash, authorizationHeader, deps.recordTokenUsage);
    if (!scope.ok) return restFailureResponse(scope);
    const limited = await deps.requestLimit(scope.userId);
    if (limited) return restFailureResponse({ ...limited, status: 429 as const });
    const device = await deps.findConnectedDevice(scope.tokenId);
    if (!device) return Response.json({ error: "Device not found." }, { status: 404 });
    return Response.json({ device });
  };
}
