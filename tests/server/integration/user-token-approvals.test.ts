import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { hashToken, newToken, setUserTokenSessionApprovals } from "../../../src/server/tokens/api";
import { GET as identity } from "../../../src/app/api/project/route";
import { GET as templates } from "../../../src/app/api/templates/route";
import { POST as runbook } from "../../../src/app/api/runbook/route";
import { POST as register } from "../../../src/app/api/projects/route";
import { POST as runner } from "../../../src/app/api/runner/route";
import { POST as runnerCredential } from "../../../src/app/api/runner/credential/route";
import { POST as agentMcp } from "../../../src/app/api/mcp/route";
import { POST as ownerMcp } from "../../../src/app/api/mcp/owner/route";
import { createBoardService } from "../../../src/server/pipeline/api";
import { cleanup, connections, fixture, type Fixture } from "./support";

const SESSION = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

function request(path: string, token: string, body?: unknown): Request {
  return new Request(`https://example.test${path}`, { method: body === undefined ? "GET" : "POST", headers: {
    authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream",
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

type ToolResult = { isError?: boolean; content: { type: string; text?: string }[] };
async function callMcp(route: typeof agentMcp, token: string, name: string, args: unknown): Promise<{ status: number; result?: ToolResult }> {
  const response = await route(request(route === agentMcp ? "/api/mcp" : "/api/mcp/owner", token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  const body = await response.text();
  if (response.status !== 200) return { status: response.status };
  const messages = response.headers.get("content-type")?.includes("text/event-stream")
    ? body.split(/\r?\n/).filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6))) : [JSON.parse(body)];
  const message = messages.find((entry) => entry.id === 1);
  assert.ok(message?.result, `MCP must reach the tool callback: ${body}`);
  return { status: response.status, result: message.result as ToolResult };
}

const refusal = (reason: string) => [{ type: "text", text: JSON.stringify({ error: reason }) }];
const sessionApprovalsOff = (result: ToolResult | undefined) => {
  assert.equal(result?.isError, true);
  assert.match(JSON.parse(result?.content[0]?.text ?? "{}").error, /^Session approvals are off for this device\./);
};

it("refuses stored legacy agent and owner tokens on every MCP and REST route before any domain work", async () => {
  const pool = connections(1); const [db] = pool.all; let f: Fixture | undefined;
  try {
    f = await fixture(db, { plan: "pro" });
    const agent = `hs_${randomBytes(32).toString("base64url")}`, owner = `ho_${randomBytes(32).toString("base64url")}`;
    await db.projectToken.create({ data: { projectId: f.projectId, hash: hashToken(agent), label: "retired agent" } });
    await db.ownerToken.create({ data: { projectId: f.projectId, userId: f.userId, hash: hashToken(owner), label: "retired owner" } });
    const before = JSON.stringify(await Promise.all([
      db.project.findUniqueOrThrow({ where: { id: f.projectId } }), db.runner.findMany({ where: { projectId: f.projectId } }),
      db.userToken.findMany({ where: { userId: f.userId } }), db.requestRateWindow.findMany({ where: { ownerUserId: f.userId } }),
      db.transitionEvent.findMany({ where: { boardItemId: f.boardItemId } }), db.projectToken.findMany({ where: { projectId: f.projectId } }),
      db.ownerToken.findMany({ where: { projectId: f.projectId } }),
    ]));
    for (const token of [agent, owner]) {
      const transports = [
        () => identity(request(`/api/project?project=${f!.id}`, token)),
        () => templates(request(`/api/templates?lang=en&project=${f!.id}`, token)),
        () => runbook(request("/api/runbook", token, { project: f!.id, version: "a".repeat(12) })),
        () => register(request("/api/projects", token, { owner: f!.id, repo: "new" })),
        () => runner(request("/api/runner", token, { op: "start", project: f!.id, session: SESSION, mode: "session", host: "pc" })),
        () => runnerCredential(request("/api/runner/credential", token, {})),
      ];
      for (const transport of transports) assert.equal((await transport()).status, 401);
      assert.equal((await callMcp(agentMcp, token, "project_get", { project: f.id })).status, 401);
      assert.equal((await callMcp(ownerMcp, token, "gate_approve", { project: f.id, key: f.key, gate: "before-plan" })).status, 401);
    }
    assert.equal(JSON.stringify(await Promise.all([
      db.project.findUniqueOrThrow({ where: { id: f.projectId } }), db.runner.findMany({ where: { projectId: f.projectId } }),
      db.userToken.findMany({ where: { userId: f.userId } }), db.requestRateWindow.findMany({ where: { ownerUserId: f.userId } }),
      db.transitionEvent.findMany({ where: { boardItemId: f.boardItemId } }), db.projectToken.findMany({ where: { projectId: f.projectId } }),
      db.ownerToken.findMany({ where: { projectId: f.projectId } }),
    ])), before);
  } finally { try { await cleanup(db, f?.userId); } finally { await pool.disconnect(); } }
});

it("a user token approves a gate from the session on Pro, records the session channel and stops once its switch is off", async () => {
  const pool = connections(1); const [db] = pool.all; let f: Fixture | undefined;
  try {
    f = await fixture(db, { plan: "pro", status: "proposed" });
    const hu = newToken(); const stored = await db.userToken.create({ data: { userId: f.userId, hash: hu.hash, label: "laptop" } });
    assert.equal(stored.sessionApprovals, true);
    await createBoardService(db).advancePipeline(f.projectId, f.key);
    const run = await db.pipelineRun.findFirstOrThrow({ where: { boardItemId: f.boardItemId } });
    const approved = await callMcp(ownerMcp, hu.plain, "gate_approve", { project: f.id, key: f.key, gate: "before-plan", gateEntry: { runId: run.id, entryId: run.entryId } });
    assert.ok(!approved.result?.isError, JSON.stringify(approved.result));
    const events = await db.transitionEvent.findMany({ where: { boardItemId: f.boardItemId, actor: "human", channel: "session" } });
    assert.deepEqual(events.map((event) => [event.from, event.to, event.actorId]), [["proposed", "planning", f.userId]]);
    assert.ok((await setUserTokenSessionApprovals(db, { userId: f.userId, tokenId: stored.id, enabled: false })).ok);
    const eventsBefore = await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } });
    const refused = await callMcp(ownerMcp, hu.plain, "gate_approve", { project: f.id, key: f.key, gate: "before-plan" });
    sessionApprovalsOff(refused.result);
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } }), eventsBefore);
    assert.ok((await setUserTokenSessionApprovals(db, { userId: f.userId, tokenId: stored.id, enabled: true })).ok);
    await db.subscription.update({ where: { userId: f.userId }, data: { plan: "free" } });
    const free = await callMcp(ownerMcp, hu.plain, "gate_approve", { project: f.id, key: f.key, gate: "before-plan" });
    assert.equal(free.result?.isError, true);
    assert.deepEqual(free.result?.content, refusal("session approvals are not on the free plan — approve in the Inbox, or upgrade the plan"));
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } }), eventsBefore);
  } finally { try { await cleanup(db, f?.userId); } finally { await pool.disconnect(); } }
});

it("a runner credential reads the project but cannot approve a gate, register a project or mint another credential", async () => {
  const pool = connections(1); const [db] = pool.all; let f: Fixture | undefined;
  try {
    f = await fixture(db, { plan: "pro", status: "proposed" });
    const hu = newToken(); const parent = await db.userToken.create({ data: { userId: f.userId, hash: hu.hash, label: "laptop" } });
    const issued = await runnerCredential(request("/api/runner/credential", hu.plain, {}));
    assert.equal(issued.status, 200);
    const { token } = await issued.json() as { token: string; expiresAt: string };
    const child = await db.userToken.findUniqueOrThrow({ where: { hash: hashToken(token) } });
    assert.deepEqual([child.parentTokenId, child.sessionApprovals], [parent.id, false]);
    const read = await callMcp(agentMcp, token, "project_get", { project: f.id });
    assert.equal(read.status, 200); assert.equal(read.result?.isError, undefined);
    const eventsBefore = await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } });
    const refused = await callMcp(ownerMcp, token, "gate_approve", { project: f.id, key: f.key, gate: "before-plan" });
    sessionApprovalsOff(refused.result);
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } }), eventsBefore);
    const registration = await register(request("/api/projects", token, { owner: f.id, repo: "new" }));
    assert.equal(registration.status, 403); assert.deepEqual(await registration.json(), { error: "A runner credential cannot register a project." });
    const minted = await runnerCredential(request("/api/runner/credential", token, {}));
    assert.equal(minted.status, 403);
    assert.equal(await db.userToken.count({ where: { userId: f.userId } }), 2);
  } finally { try { await cleanup(db, f?.userId); } finally { await pool.disconnect(); } }
});
