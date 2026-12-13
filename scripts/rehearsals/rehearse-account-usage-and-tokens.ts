import { readActionRegistry, resolveActionId } from "../../tests/build-output/fixtures/action-manifest";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { config } from "dotenv";
import { encode } from "next-auth/jwt";
import { validateTestDatabase } from "../lib/test-database.mjs";
import { hashToken, newToken } from "../../src/server/tokens/api";
import { grantUsageResets } from "../../src/server/usage/api";

async function main(): Promise<void> {
  config({ quiet: true });
  const url = validateTestDatabase(process.env);
  const previousDatabase = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url;
  const { connections, fixture, cleanup } = await import("../../tests/server/integration/support");
  const pool = connections(1); const db = pool.all[0];
  const secret = randomBytes(32).toString("hex");
  const origin = "http://127.0.0.1:55476";
  const browserOrigin = "http://127.0.0.1:55478";
  const cookieName = "authjs.session-token";
  let server: ChildProcess | undefined, bridge: Server | undefined, proxy: Server | undefined;
  let owner: Awaited<ReturnType<typeof fixture>> | undefined, foreign: typeof owner;
  let loseNext = false;
  const entries = readActionRegistry(".next/server/server-reference-manifest.json");
  const actions = {
    resetUsage: ["src/fsd/features/reset-usage/api/reset-usage.server.ts", "/settings/usage"],
    findConnectRequest: ["src/fsd/features/connect-device/api/connect-device.server.ts", "/connect"],
    decideConnectRequest: ["src/fsd/features/connect-device/api/connect-device.server.ts", "/connect"],
    renameDevice: ["src/fsd/features/manage-device/api/manage-device.server.ts", "/settings/devices"],
    disconnectDevice: ["src/fsd/features/manage-device/api/manage-device.server.ts", "/settings/devices"],
  } as const;
  const actionId = (name: keyof typeof actions): string => resolveActionId(entries, { sourcePath: actions[name][0], exportName: name, runtime: "node" });
  const cookie = async (userId: string) => `${cookieName}=${await encode({ token: { uid: userId, name: "Usage fixture" }, secret, salt: cookieName, maxAge: 3600 })}`;
  async function post(name: keyof typeof actions, args: unknown[], session?: string): Promise<{ status: number; text: string }> {
    const response: Response = await fetch(`${origin}${actions[name][1]}`, { method: "POST", redirect: "manual", headers: {
      origin, "next-action": actionId(name), "content-type": "text/plain;charset=UTF-8", accept: "text/x-component", ...(session ? { cookie: session } : {}),
    }, body: JSON.stringify(args, (_key, value) => value === undefined ? "$undefined" : value) });
    return { status: response.status, text: await response.text() };
  }
  async function json(path: string, body: unknown): Promise<{ status: number; headers: Headers; body: Record<string, unknown> }> {
    const response: Response = await fetch(origin + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, headers: response.headers, body: await response.json() as Record<string, unknown> };
  }
  async function rpc(path: string, token: string, method: string, params: unknown): Promise<Response> {
    return fetch(origin + path, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  }
  async function get(path: string, session: string): Promise<string> {
    const response: Response = await fetch(origin + path, { headers: { cookie: session } }); assert.equal(response.status, 200); return (await response.text()).replace(/<!--[\s\S]*?-->/g, "");
  }
  try {
    owner = await fixture(db, { plan: "pro" }); foreign = await fixture(db);
    const session = await cookie(owner.userId), foreignSession = await cookie(foreign.userId);
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "55476"], {
      env: { ...process.env, DATABASE_URL: url, AUTH_SECRET: secret, AUTH_URL: origin, AUTH_TRUST_HOST: "true" }, stdio: "ignore", windowsHide: true,
    });
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (server.exitCode !== null) throw new Error("Local Next server exited");
      try { ready = (await fetch(origin + "/login")).status === 200; } catch {   }
      if (ready) break; await delay(100);
    }
    assert.ok(ready, "Local Next server must start");
    const findToken = (where: { id?: string; hash?: string }) => db.userToken.findFirstOrThrow({ where });
    const countTokens = () => db.userToken.count({ where: { userId: owner!.userId } });
    const snapshot = () => db.userToken.findMany({ where: { userId: owner!.userId }, orderBy: { id: "asc" } });
    const label = "usage fixture laptop";
    const ticket = await json("/api/connect", { name: label, os: "macos" });
    assert.equal(ticket.status, 201);
    const code = String(ticket.body.code), receiveSecret = String(ticket.body.secret);
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.deepEqual((await json("/api/connect/receive", { secret: receiveSecret })).body, { state: "pending" });
    const early = await json("/api/connect/receive", { secret: receiveSecret });
    assert.equal(early.status, 429); assert.equal(early.body.code, "SLOW_DOWN"); assert.equal(early.headers.get("Retry-After"), String(early.body.retryAfterSec));
    assert.equal((await json("/api/connect/receive", { secret: "not-a-connect-secret" })).status, 404);
    const request = () => db.deviceConnectRequest.findUniqueOrThrow({ where: { code: code.replace("-", "") } });
    const waiting = await request();
    await post("decideConnectRequest", [code, "allow"]); assert.deepEqual(await request(), waiting);
    assert.ok((await post("findConnectRequest", ["ZZZZ-2222"], session)).text.includes('"reason":"no-match"'));
    const found = await post("findConnectRequest", [code.replace("-", " ").toLowerCase()], session);
    assert.ok(found.text.includes('"ok":true') && found.text.includes(label) && found.text.includes('"os":"macos"'));
    assert.deepEqual(await request(), waiting); assert.equal(await countTokens(), 0);
    assert.ok((await post("decideConnectRequest", [code, "allow"], session)).text.includes('"decision":"allow"'));
    assert.ok((await post("decideConnectRequest", [code, "deny"], session)).text.includes('"reason":"no-match"'));
    assert.equal((await request()).state, "allowed"); assert.equal(await countTokens(), 0);
    await delay(2100);
    const received = await json("/api/connect/receive", { secret: receiveSecret });
    assert.equal(received.status, 200); assert.match(received.headers.get("Cache-Control") ?? "", /no-store/);
    assert.equal(received.body.state, "connected"); assert.deepEqual(received.body.device, { name: label, os: "macos" });
    const deviceToken = String(received.body.token); assert.match(deviceToken, /^hu_[A-Za-z0-9_-]{43}$/);
    const row = await findToken({ hash: hashToken(deviceToken) });
    assert.equal(row.userId, owner.userId); assert.equal(row.label, label); assert.equal(row.deviceOs, "macos");
    assert.equal(row.parentTokenId, null); assert.equal(row.sessionApprovals, true); assert.equal(row.expiresAt, null); assert.ok(row.usageTrackingStartedAt);
    assert.deepEqual({ state: (await request()).state, tokenId: (await request()).tokenId }, { state: "received", tokenId: row.id });
    await delay(2100);
    assert.deepEqual((await json("/api/connect/receive", { secret: receiveSecret })).body, { state: "used" }); assert.equal(await countTokens(), 1);
    const refused = await json("/api/connect", { name: "denied fixture", os: "linux" });
    assert.ok((await post("decideConnectRequest", [String(refused.body.code), "deny"], session)).text.includes('"decision":"deny"'));
    assert.deepEqual((await json("/api/connect/receive", { secret: String(refused.body.secret) })).body, { state: "denied" }); assert.equal(await countTokens(), 1);
    const device = (token?: string) => fetch(origin + "/api/device", { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const deviceResponse = await device(deviceToken);
    assert.equal(deviceResponse.status, 200); assert.deepEqual(await deviceResponse.json(), { device: { name: label, os: "macos" } });
    assert.ok((await findToken({ id: row.id })).lastUsedAt); assert.equal((await device()).status, 401);
    const sentinel = newToken();
    await db.userToken.create({ data: { userId: owner.userId, hash: sentinel.hash, label: "sentinel" } });
    const beforeInvalid = await snapshot();
    for (const invalidId of ["", " \t", undefined, null, {}, []]) {
      const refusedName = await post("renameDevice", [invalidId, "must not apply"], session);
      assert.ok(refusedName.text.includes("Device not found"));
      const thrown = await post("disconnectDevice", [invalidId], session);
      assert.ok(thrown.status >= 400 || thrown.text.includes(':E{'), "production disconnect must reject malformed input");
      assert.deepEqual(await snapshot(), beforeInvalid);
    }
    const renamed = await post("renameDevice", [row.id, "user renamed"], session);
    assert.ok(renamed.text.includes('"success":true'));
    const read = () => findToken({ id: row.id });
    const changed = await read(); assert.deepEqual({ ...changed, lastUsedAt: null }, { ...row, label: "user renamed", lastUsedAt: null });
    await post("renameDevice", [row.id, "foreign"], foreignSession); assert.deepEqual(await read(), changed);
    await post("renameDevice", [row.id, "anonymous"]); assert.deepEqual(await read(), changed);
    await post("disconnectDevice", [row.id], foreignSession); assert.deepEqual(await read(), changed);
    await post("disconnectDevice", [row.id]); assert.deepEqual(await read(), changed);
    const blank = await post("renameDevice", [row.id, " "], session); assert.ok(blank.text.includes("Enter a device name")); assert.deepEqual(await read(), changed);
    await post("disconnectDevice", [row.id], session); assert.ok((await read()).revokedAt);
    assert.equal((await findToken({ hash: sentinel.hash })).revokedAt, null, "disconnect touches only the selected device");
    assert.equal((await device(deviceToken)).status, 401);
    const markup = await get("/settings/devices", session);
    assert.ok(markup.includes("Connected devices") && markup.includes("sentinel") && !markup.includes("user renamed"));
    await db.requestRateWindow.deleteMany({ where: { ownerUserId: owner.userId } });
    for (const [available, disconnectedAt, plan] of [[false, null, "pro"], [false, new Date(), "pro"], [true, null, "free"]] as const) {
      await db.project.update({ where: { id: owner.projectId }, data: { available, disconnectedAt } });
      await db.subscription.update({ where: { userId: owner.userId }, data: { plan } });
      const probe = newToken();
      const probeRow = await db.userToken.create({ data: { hash: probe.hash, label: "recovery probe", userId: owner.userId } });
      const named = await post("renameDevice", [probeRow.id, "recovery named"], session);
      assert.ok(named.text.includes('"success":true'));
      await post("disconnectDevice", [probeRow.id], session);
      assert.ok((await findToken({ id: probeRow.id })).revokedAt);
    }
    await db.project.update({ where: { id: owner.projectId }, data: { available: true, disconnectedAt: null } });
    await db.subscription.update({ where: { userId: owner.userId }, data: { plan: "pro" } });
    const user = newToken();
    await db.userToken.create({ data: { hash: user.hash, label: "user browser fixture", expiresAt: new Date(0), usageTrackingStartedAt: new Date(), userId: owner.userId } });
    for (const path of ["/api/project", "/api/templates", "/api/runbook", "/api/projects"]) {
      const response: Response = await fetch(`${origin}${path}?project=${owner.id}`, { method: path === "/api/runbook" || path === "/api/projects" ? "POST" : "GET",
        headers: { authorization: `Bearer ${user.plain}` }, body: path === "/api/runbook" || path === "/api/projects" ? "{}" : undefined });
      assert.equal(response.status, 401);
    }
    for (const path of ["/api/mcp", "/api/mcp/owner"]) {
      for (const token of [user.plain, `hs_${"a".repeat(43)}`, `ho_${"o".repeat(43)}`]) assert.equal((await rpc(path, token, "tools/list", {})).status, 401);
    }
    const expiredRow = await findToken({ hash: user.hash }); assert.equal(expiredRow.lastUsedAt, null);
    await db.userToken.updateMany({ where: { id: expiredRow.id }, data: { expiresAt: null } });
    const tokens = { user };
    const userBefore = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });
    const initial = await rpc("/api/mcp", tokens.user.plain, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } });
    assert.equal(initial.status, 200);
    assert.equal((await rpc("/api/mcp", tokens.user.plain, "tools/list", {})).status, 200);
    assert.equal((await rpc("/api/mcp", tokens.user.plain, "tools/call", { name: "agent_next", arguments: { project: owner.id } })).status, 200);
    assert.equal(await db.requestRateWindow.count({ where: { ownerUserId: owner.userId } }), 0);
    assert.equal((await rpc("/api/mcp", tokens.user.plain, "tools/call", { name: "project_get", arguments: { project: foreign.id } })).status, 200);
    assert.equal(await db.requestRateWindow.count({ where: { ownerUserId: owner.userId } }), 0);
    const args: Record<string, Record<string, unknown>> = {
      project_get: {}, project_sync: { workspaces: [] }, backlog_list: {}, backlog_get: { key: "missing" },
      backlog_add: { runId: "missing", title: "fixture", area: "web", source: "fixture", type: "feat" },
      board_list: {}, board_get: { key: "missing" }, board_propose: { key: "missing", agent: "dev", reason: "fixture" },
      board_transition: { key: "missing", to: "on_hold", result: "fixture" }, plan_submit: { key: "missing", path: "fixture.md", commit: "fixture" },
      report_submit: { key: "missing", actor: "dev", path: "fixture.md", commit: "fixture" }, validation_record: { key: "missing", text: "fixture" },
      agent_next: { agent: "invalid-fixture-agent" }, pipeline_next: { key: "missing" },
    };
    let calls = 0;
    for (const [name, input] of Object.entries(args)) {
      const response: Response = await rpc("/api/mcp", tokens.user.plain, "tools/call", { name, arguments: { ...input, project: owner.id } });
      assert.equal(response.status, 200);
      calls++;
      const budgets: {scope:string;count:number}[] = await db.requestRateWindow.findMany({ where: { ownerUserId: owner.userId } });
      assert.equal(budgets.length, 2); assert.ok(budgets.every((row) => row.count === calls), name);
    }
    const gateResponse = await rpc("/api/mcp/owner", tokens.user.plain, "tools/call", { name: "gate_approve", arguments: { project: owner.id, key: "missing", gate: "before-implement" } }); assert.equal(gateResponse.status, 200);
    const ownerBudgets = await db.requestRateWindow.findMany({ where: { ownerUserId: owner.userId } }); assert.ok(ownerBudgets.every((row) => row.count === 15));
    const after = await db.user.findUniqueOrThrow({ where: { id: owner.userId } }); assert.equal(after.usageRunCount, userBefore.usageRunCount);
    await db.requestRateWindow.updateMany({ where: { ownerUserId: owner.userId, scope: "account" }, data: { count: 1200 } });
    for (const path of ["/api/project", "/api/templates", "/api/runbook", "/api/projects"]) {
      const response: Response = await fetch(`${origin}${path}?project=${owner.id}`, { method: path === "/api/runbook" || path === "/api/projects" ? "POST" : "GET",
        headers: { authorization: `Bearer ${tokens.user.plain}` }, body: path === "/api/runbook" || path === "/api/projects" ? JSON.stringify({ project: owner.id }) : undefined });
      assert.equal(response.status, 429); const body = await response.json();
      assert.equal(body.code, "RATE_LIMITED"); assert.equal(response.headers.get("Retry-After"), String(body.retryAfterSec));
    }
    for (const [path, token, name, input] of [["/api/mcp", tokens.user.plain, "project_get", { project: owner.id }],
      ["/api/mcp/owner", tokens.user.plain, "gate_approve", { project: owner.id, key: "missing", gate: "before-implement" }]] as const) {
      const response: Response = await rpc(path, token, "tools/call", { name, arguments: input });
      assert.equal(response.status, 200); const text = await response.text();
      const json = response.headers.get("content-type")?.includes("text/event-stream")
        ? JSON.parse(text.split(/\r?\n/).find((line) => line.startsWith("data: "))!.slice(6)) : JSON.parse(text);
      assert.equal(json.result.isError, true); assert.equal(JSON.parse(json.result.content[0].text).code, "RATE_LIMITED");
    }
    assert.ok((await db.requestRateWindow.findMany({ where: { ownerUserId: owner.userId } })).every((row) => row.count === (row.scope === "account" ? 1200 : 15)));
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: owner.userId } })).usageRunCount, after.usageRunCount);
    await db.requestRateWindow.deleteMany({ where: { ownerUserId: owner.userId } });
    const anchor = new Date();
    for (const [plan, count, expected] of [["free", 10, "50% used"], ["pro", 100, "100% used"], ["max", 150, "Unlimited"]] as const) {
      await db.subscription.update({ where: { userId: owner.userId }, data: { plan } });
      await db.user.update({ where: { id: owner.userId }, data: { usageWindowStartedAt: anchor, usageRunCount: count } });
      const usage = await get("/settings/usage", session);
      assert.ok(usage.includes(expected));
      assert.equal(usage.includes(anchor.toISOString()), false);
      assert.equal(usage.includes(new Date(anchor.getTime() + 5 * 3600_000).toISOString()), plan !== "max");
    }
    await db.subscription.update({ where: { userId: owner.userId }, data: { plan: "pro" } });
    await db.user.update({ where: { id: owner.userId }, data: { usageWindowStartedAt: new Date(Date.now() - 5 * 3600_000), usageRunCount: 100 } });
    assert.ok((await get("/settings/usage", session)).includes("0% used"));
    assert.doesNotMatch(await get("/billing", session), /account-usage-heading|% used|role="progressbar"/);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: owner.userId } })).usageRunCount, 100);
    const userId = owner.userId;
    const windowStart = new Date();
    const resetAt = new Date(windowStart.getTime() + 5 * 3600_000).toISOString();
    await db.user.update({ where: { id: userId }, data: { usageWindowStartedAt: windowStart, usageRunCount: 65 } });
    await grantUsageResets(db, userId, { source: "compensation", count: 1, requestId: randomUUID(), expiresAt: null });
    const pass = await db.usageResetPass.findFirstOrThrow({ where: { userId, source: "compensation" } });
    const resetRequest = { passId: pass.id, plan: "pro", resetVersion: 0, percent: 65, resetAt };
    assert.ok(!(await post("resetUsage", [resetRequest], foreignSession)).text.includes('"success":true'));
    assert.ok((await post("resetUsage", [resetRequest], session)).text.includes('"success":true'));
    const cleared = await get("/settings/usage", session);
    assert.ok(cleared.includes("0% used") && cleared.includes(resetAt));
    assert.ok((await db.usageResetPass.findUniqueOrThrow({ where: { id: pass.id } })).usedAt);
    await db.user.update({ where: { id: userId }, data: { usageRunCount: 65 } });
    assert.ok((await post("resetUsage", [resetRequest], session)).text.includes('"success":false'));
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: userId } })).usageRunCount, 65);
    assert.equal(await db.usageResetPass.count({ where: { userId, usedAt: null } }), 1);
    console.log("Next HTTP rehearsal passed: device management, auth and rate paths, Usage snapshots, Billing, reset and replay.");
    if (process.argv.includes("--interactive")) {
      if (!process.argv.includes("--single-pass")) {
        for (const days of [2, 7]) {
          const expiresAt = new Date(windowStart.getTime() + days * 86_400_000).toISOString();
          await grantUsageResets(db, userId, { source: "event", count: 2, requestId: randomUUID(), expiresAt });
        }
      }
      let finish!: () => void; const finished = new Promise<void>((resolve) => { finish = resolve; });
      proxy = createServer(async (req, res) => {
        try {
          const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const headers = new Headers(); for (const [key, value] of Object.entries(req.headers)) if (value && !["host", "connection", "content-length"].includes(key)) headers.set(key, Array.isArray(value) ? value.join(",") : value);
          headers.set("origin", origin);
          const lose = loseNext && req.method === "POST" && Boolean(req.headers["next-action"]); if (lose) loseNext = false;
          const response: Response = await fetch(origin + req.url, { method: req.method, headers, redirect: "manual", ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
          const body = Buffer.from(await response.arrayBuffer());
          if (lose) { res.writeHead(200, { "content-type": "text/x-component" }); res.end("0:"); return; }
          res.writeHead(response.status, Object.fromEntries([...response.headers].filter(([key]) => !["content-encoding", "content-length", "transfer-encoding"].includes(key)))); res.end(body);
        } catch { res.writeHead(502).end("Fixture transport unavailable"); }
      });
      await new Promise<void>((resolve, reject) => { proxy!.once("error", reject); proxy!.listen(55478, "127.0.0.1", resolve); });
      bridge = createServer(async (req, res) => {
        if (req.url === "/finish") { res.end("Fixture cleanup started"); finish(); return; }
        if (req.url === "/lose-next-action") { loseNext = true; res.end("Next action response will be lost"); return; }
        if (req.url === "/state") {
          try {
            const rows = await db.userToken.findMany({ where: { userId: owner!.userId, parentTokenId: null }, select: { id: true, label: true, revokedAt: true, sessionApprovals: true } });
            res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
            res.end(JSON.stringify({ devices: rows.map(row => ({ id: row.id, name: row.label, connected: row.revokedAt === null, sessionApprovals: row.sessionApprovals })) }));
          } catch { res.writeHead(500).end("Fixture state unavailable"); }
          return;
        }
        const path = req.url === "/billing" || req.url === "/settings/usage" ? req.url : "/settings/devices";
        res.writeHead(302, { "set-cookie": `${session}; Path=/; HttpOnly; SameSite=Lax`, location: browserOrigin + path }); res.end();
      });
      await new Promise<void>((resolve, reject) => { bridge!.once("error", reject); bridge!.listen(55477, "127.0.0.1", resolve); });
      console.log("UI fixture ready at http://127.0.0.1:55477/user (/settings/usage, /billing, /state, /lose-next-action, /finish). Loopback only.");
      await finished;
    }
  } finally {
    for (const listener of [bridge, proxy]) if (listener) { listener.closeAllConnections(); await new Promise<void>((resolve) => listener.close(() => resolve())); }
    if (server && server.exitCode === null) { const exited = new Promise<void>((resolve) => server!.once("exit", () => resolve())); server.kill(); await exited; }
    await cleanup(db, owner?.userId); await cleanup(db, foreign?.userId); await pool.disconnect(); process.env.DATABASE_URL = previousDatabase;
  }
}
void main().catch((error: unknown) => {
  const location = error instanceof Error ? error.stack?.split("\n").find((line) => line.includes("rehearse-account-usage-and-tokens.ts:")) : undefined;
  console.error("Account usage/token rehearsal failed; no credentials or database details emitted.", location?.trim() ?? "before rehearsal assertion");
  process.exitCode = 1;
});
