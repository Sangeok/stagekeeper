import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as model from "../model/connect-request";
import type { decideConnectRequest, findConnectRequest } from "./connect-device.server";

type Call = { db: unknown; limit: unknown; input: Record<string, unknown>; at: string };
type DomainResult = Record<string, unknown>;

const NO_MATCH = "That code doesn't match a waiting request. Check the code in your terminal.";
const EXPIRED = "That request expired. Run init again to get a new code.";
const LIMITED = { ok: false, code: "RATE_LIMITED", retryAfterSec: 42, reason: "Request limit reached. Retry after 42 seconds." };

function loadActions(result: DomainResult, { signedIn = true } = {}) {
  const code = ts.transpileModule(readFileSync("src/fsd/features/connect-device/api/connect-device.server.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const prisma = { name: "prisma" };
  const limitConnectCode = async () => null;
  const calls: Call[] = [];
  const domain = (kind: string) => async (db: unknown, limit: unknown, input: Record<string, unknown>, at: Date) => {
    calls.push({ db, limit, input: { kind, ...input }, at: Object.prototype.toString.call(at) });
    return result;
  };
  const deps: Record<string, unknown> = {
    "next/navigation": { redirect: (path: string) => { throw new Error(`NEXT_REDIRECT ${path}`); } },
    "@/server/auth/config.base": { DEVICE_CONNECT_SIGN_IN_PATH: "/login?callbackUrl=%2Fconnect", ACCOUNT_SETTINGS_PATH: "/settings/account" },
    "@/server/auth/guard": { requireUser: async () => { if (!signedIn) throw new Error("NEXT_REDIRECT"); return { userId: "u", webSessionVersion: 7 }; } },
    "@/server/db": { prisma },
    "@/server/usage/api.server": { limitConnectCode },
    "@/server/tokens/api": { findConnectRequest: domain("find"), decideConnectRequest: domain("decide") },
    "../model/connect-request": model,
  };
  const exports = {} as { findConnectRequest: typeof findConnectRequest; decideConnectRequest: typeof decideConnectRequest };
  runInNewContext(code, { exports, require: (name: string) => Object.hasOwn(deps, name) ? deps[name] : assert.fail(`unexpected import ${name}`) });
  return { actions: exports, calls, prisma, limitConnectCode };
}

it("looks up a code for the signed-in user through the code limit and returns the waiting request", async () => {
  const request = { name: "desk", os: "macos", requestedAt: "2026-12-06T09:30:00.000Z" };
  const { actions, calls, prisma, limitConnectCode } = loadActions({ ok: true, item: request });

  const result = await actions.findConnectRequest("kxrt-4821");

  assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: true, request });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.db, prisma); assert.equal(calls[0]!.limit, limitConnectCode);
  assert.deepEqual(calls[0]!.input, { kind: "find", userId: "u", code: "kxrt-4821" });
  assert.equal(calls[0]!.at, "[object Date]");
});

it("answers allow and deny for the signed-in user", async () => {
  for (const decision of ["allow", "deny"] as const) {
    const { actions, calls } = loadActions({ ok: true, item: null });

    const result = await actions.decideConnectRequest("KXRT4821", decision);

    assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: true, decision });
    assert.deepEqual(calls.map(call => call.input), [{ kind: "decide", userId: "u", webSessionVersion: 7, code: "KXRT4821", decision }]);
  }
});

it("returns to sign-in when a concurrent session termination blocks approval", async () => {
  const { actions, calls } = loadActions({ ok: false, reason: "session-ended" });
  await assert.rejects(actions.decideConnectRequest("KXRT4821", "allow"), { message: "NEXT_REDIRECT /login?callbackUrl=%2Fconnect" });
  assert.equal(calls[0]?.input.webSessionVersion, 7);
});

it("returns to account settings when the member was restricted during approval", async () => {
  const { actions } = loadActions({ ok: false, reason: "account-restricted" });
  await assert.rejects(actions.decideConnectRequest("KXRT4821", "allow"), { message: "NEXT_REDIRECT /settings/account" });
});

it("turns no-match, expired and the request limit into the connect page's sentences", async () => {
  const cases: [DomainResult, { reason: string; message: string }][] = [
    [{ ok: false, reason: "no-match" }, { reason: "no-match", message: NO_MATCH }],
    [{ ok: false, reason: "expired" }, { reason: "expired", message: EXPIRED }],
    [LIMITED, { reason: "rate-limited", message: "Request limit reached. Retry after 42 seconds." }],
  ];
  for (const [domainResult, expected] of cases) {
    const { actions } = loadActions(domainResult);

    for (const result of [await actions.findConnectRequest("KXRT4821"), await actions.decideConnectRequest("KXRT4821", "allow")]) {
      assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: false, ...expected }, expected.reason);
    }
  }
});

it("reads a code that is not text as no match without a lookup", async () => {
  const { actions, calls } = loadActions({ ok: true, item: null });

  for (const result of [await actions.findConnectRequest(42 as unknown as string), await actions.decideConnectRequest(null as unknown as string, "allow")]) {
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: false, reason: "no-match", message: NO_MATCH });
  }
  assert.deepEqual(calls, []);
});

it("refuses a signed-out caller before the code limit or the request is touched", async () => {
  const { actions, calls } = loadActions({ ok: true, item: null }, { signedIn: false });

  await assert.rejects(actions.findConnectRequest("KXRT4821"), /NEXT_REDIRECT/);
  await assert.rejects(actions.decideConnectRequest("KXRT4821", "allow"), /NEXT_REDIRECT/);

  assert.deepEqual(calls, []);
});
