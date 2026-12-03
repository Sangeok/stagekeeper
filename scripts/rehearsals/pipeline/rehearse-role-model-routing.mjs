import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gitRoot, startSession, checkSession, requestStop, releaseSession, registerChild, settleChild, stateFiles } from "../../../plugin/runtime/local-session.mjs";
import { runIsolatedModelTurn } from "../../../plugin/runtime/model-transport.mjs";
import { createClaudeToolEvidence } from "../../../plugin/runtime/claude-tool-evidence.mjs";
import { isModelId } from "../../../packages/shared/execution/model-selection.mjs";

async function fixtureBridge(name, client, perform) {
  const capability = randomUUID();
  let model = null, calls = 0, failure = null;
  const pending = new Set(), evidence = createClaudeToolEvidence();
  async function handle(req, res) {
    if (req.url !== "/" + capability || req.method !== "POST") { res.writeHead(404).end(); return; }
    let id = null;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 32768) throw new Error();
        chunks.push(chunk);
      }
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      id = message.id;
      if (message.method.startsWith("notifications/")) { res.writeHead(202).end(); return; }
      let result;
      if (message.method === "initialize") result = { protocolVersion: message.params.protocolVersion, serverInfo: { name: "fixture", version: "1" }, capabilities: { tools: {} } };
      else if (message.method === "tools/list") result = { tools: [{ name, description: name === "dispatch_role" ? "Run the assigned independent reviewer." : "Read the assigned synthetic plan.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }] };
      else if (message.method === "tools/call") {
        if (client === "claude") await evidence.consume(message.params._meta?.["claudecode/toolUseId"], "mcp__harness__" + message.params.name, message.params.arguments ?? {});
        if (!model || message.params.name !== name || Object.keys(message.params.arguments ?? {}).length || calls !== 0) throw new Error();
        calls++;
        result = { content: [{ type: "text", text: await perform() }] };
      } else throw new Error();
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    } catch (error) { failure = error.message || "Tool was unavailable or its model evidence was missing."; res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: "Fixture request refused." } })); }
  }
  const server = createServer((req, res) => {
    const job = handle(req, res); pending.add(job); void job.finally(() => pending.delete(job)).catch(() => res.destroy());
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return {
    url: `http://127.0.0.1:${server.address().port}/${capability}`,
    tools: [name],
    admit(value) { model = value; },
    admitTool(id, tool, input) { evidence.announce(id, tool, input); },
    revoke() { model = null; evidence.close(); },
    calls: () => calls, failure: () => failure,
    async close() {
      model = null; server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
      await Promise.allSettled([...pending]);
    },
  };
}

export async function rehearseRoleModelRouting(ownerClient, models, resolveClient) {
  const childClient = ownerClient === "claude" ? "codex" : "claude";
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "stagekeeper-model-routing-"));
  const cwd = path.join(root, "empty"); mkdirSync(cwd);
  execFileSync("git", ["init", "-q", root]);
  const binding = { root, project: "model-fixture", server: "https://fixture.invalid", tokenHash: "a".repeat(64), configHash: "b".repeat(64) };
  const files = stateFiles(gitRoot(root).directory), owner = await startSession(files, binding, { client: ownerClient, commit: false, propose: false });
  const session = owner.session, value = randomUUID(), children = new Set();
  const abort = new AbortController();
  const options = { cwd, timeoutMs: 120000, signal: abort.signal,
    onSpawn: async child => { await registerChild(files, session, binding, child); children.add(child.nonce); },
    onSettled: async child => { await settleChild(files, session, child); children.delete(child.nonce); } };
  const checkOwner = async () => {
    const state = await checkSession(files, session, binding);
    if (state.event !== "owned" || state.client !== ownerClient || state.lifecycle !== "active") throw new Error("Session ownership changed.");
  };
  let childResult;
  const child = await fixtureBridge("read_plan", childClient, async () => { await checkOwner(); return value; });
  const parent = await fixtureBridge("dispatch_role", ownerClient, async () => {
    await checkOwner();
    childResult = await runIsolatedModelTurn({ ...options, ...child, client: childClient, model: models[childClient],
      instructions: "You are an independent synthetic plan reviewer. Use only your one tool.", prompt: "Call read_plan once and return the exact value." }, resolveClient);
    if (child.calls() !== 1 || !childResult.report.includes(value)) throw new Error("Missing role result.");
    return childResult.report;
  });
  try {
    const result = await runIsolatedModelTurn({ ...options, ...parent, client: ownerClient, model: models[ownerClient],
      instructions: "You coordinate a synthetic test. Only dispatch the assigned role.", prompt: "Call dispatch_role once and return the exact value it reports." }, resolveClient);
    if (parent.calls() !== 1 || !result.report.includes(value) || children.size) throw new Error(parent.failure() ?? child.failure() ?? `Incomplete isolated role handoff (parent calls ${parent.calls()}, role calls ${child.calls()}, active children ${children.size}).`);
    await checkOwner();
    return { os: process.platform, mode: "foreground-fixture", ownerClient, ownerModel: result.model,
      roleClient: childClient, roleModel: childResult.model, roleCalls: child.calls(), parentCalls: parent.calls(), settled: true };
  } finally {
    abort.abort();
    await parent.close(); await child.close();
    await requestStop(files, session);
    const released = await releaseSession(files, session);
    if (released.event === "released") rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [flag, codex, claude, ...rest] = process.argv.slice(2);
  if (flag !== "--run-models" || !isModelId(codex) || !isModelId(claude) || rest.length) {
    console.error("Usage: node scripts/rehearsals/pipeline/rehearse-role-model-routing.mjs --run-models <codex-model> <claude-model>"); process.exitCode = 2;
  } else {
    for (const client of ["codex", "claude"]) {
      try { console.log(JSON.stringify(await rehearseRoleModelRouting(client, { codex, claude }))); }
      catch (error) { console.error(JSON.stringify({ ownerClient: client, qualified: false, reason: error.message })); process.exitCode = 1; }
    }
  }
}
