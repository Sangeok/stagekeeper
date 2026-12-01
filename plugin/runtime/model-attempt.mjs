import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, existsSync, unlinkSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { MODEL_ROUTING_PROTOCOL, isModelTarget } from "../lib/execution/model-selection.mjs";
import { atomicWrite, readState, requireOwnership, withGuard, checkSession } from "./local-session.mjs";
import { callTool, McpDomainError, McpInputError } from "./mcp-client.mjs";
import { createClaudeToolEvidence } from "./claude-tool-evidence.mjs";
import { modelCaller } from "./runner-client.mjs";
import { safeTarget } from "./file-ownership.mjs";

export function callIdentity(value) {
  const hex = createHash("sha256").update(String(value)).digest("hex");
  return [hex.slice(0, 8),hex.slice(8, 12),"4" + hex.slice(13,16),"a" + hex.slice(17,20),hex.slice(20,32)].join("-");
}

export async function sendModelWrite(send, clearPending, canRetry) {
  let result;
  try {
    result = await send();
  } catch (error) {
    if (error instanceof McpDomainError || error instanceof McpInputError) {
      clearPending();
      throw error;
    }
    if (!canRetry()) throw error;
    result = await send();
  }
  clearPending();
  return result;
}

function writerRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return true;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; }
}

export async function recoverModelAttempts(input, files) {
  const directory = safeTarget(path.dirname(files.lock), "model-attempts");
  if (!existsSync(directory)) return;
  const records = await withGuard(files, () => readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).flatMap(name => {
    const file = safeTarget(directory, name);
    try {
      const record = JSON.parse(readFileSync(file, "utf8"));
      return record?.scope && record.requestId && record.proof ? [{ file, record }] : [];
    } catch (error) {
      if (error instanceof SyntaxError || error.code === "ENOENT") return [];
      throw error;
    }
  }));
  records.sort((a, b) => Number(Boolean(b.record.parent)) - Number(Boolean(a.record.parent)));
  for (const { file, record } of records) {
    if (!isDeepStrictEqual(record.binding, input.binding) || (!record.released && writerRunning(record.pid))) continue;
    const control = (action, values = {}) => callTool({ ...input, modelProof: undefined }, "pipeline_next", {
      ...(record.key ? { key: record.key } : {}), modelControl: { ...record.scope, proof: record.proof, requestId: record.requestId,
        ...(record.parent ? { parent: record.parent } : {}), action, ...values },
    });
    if (!record.finish && record.started && !record.terminal) continue;
    try {
      if (!record.reserved) await control("reserve");
      const finish = record.finish ?? (record.started ? { state: "uncertain", reason: "completion" } : { state: "failed", reason: "completion" });
      const result = await control("finish", finish);
      if (result.state !== finish.state) continue;
      if (result.state === "uncertain") {
        if (!record.terminal || !record.pendingWrite) continue;
        const receipt = await control("receipt", { operationId: record.pendingWrite.callId });
        if (receipt.state !== "uncertain" || receipt.recorded !== false) continue;
        const settled = await control("finish", { state: "failed", reason: "failed" });
        if (settled.state !== "failed") continue;
      }
      await withGuard(files, () => {
        if (existsSync(file) && JSON.parse(readFileSync(file, "utf8")).requestId === record.requestId) unlinkSync(file);
      });
    } catch (error) {
      if (!(error instanceof McpDomainError)) throw error;
    }
  }
}

export async function withModelAttempt(options, work) {
  const diagnostics = options.diagnostics ?? options.parent?.diagnostics;
  const trace = options.trace ?? diagnostics?.attempt(options.actor, options.target.role, options.dispatchReceipt);
  try {
    return await executeAttempt(options, work, diagnostics, trace);
  } catch (error) {
    trace?.fail(error);
    throw error;
  }
}

async function executeAttempt({ input, files, session, target, actor, parent }, work, diagnostics, trace) {
  if (target.protocol !== MODEL_ROUTING_PROTOCOL || !isModelTarget(target.role) || !isModelTarget(target.owner)
    || !target.entry?.entryId || !target.entry?.runId || !["work","item"].includes(target.kind)) throw new Error("Invalid server model target.");
  const owner = await checkSession(files, session, input.binding);
  if (owner.event !== "owned" || owner.lifecycle !== "active" || owner.client !== target.owner.client) throw new Error("The selected main-loop client must own this session.");
  const scope = { ...modelCaller(session, owner.client, owner.mode === "resident" ? "resident" : "foreground"), kind: target.kind, entry: target.entry, actor };
  const location = path.dirname(files.lock);
  const directory = safeTarget(location, "model-attempts");
  const identity = createHash("sha256").update(JSON.stringify([session, target.kind, target.entry.runId, target.entry.entryId, actor])).digest("hex");
  const file = safeTarget(location, path.join("model-attempts", identity + ".json"));
  const results = safeTarget(location, "model-results");
  const resultFile = id => {
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid saved role result.");
    return safeTarget(location, path.join("model-results", id + ".json"));
  };
  const proof = { id: randomUUID(), secret: randomBytes(32).toString("hex") };
  const requestId = randomUUID();
  const control = (action, extra = {}) => callTool({ ...input, modelProof: undefined }, "pipeline_next", { ...(target.key ? { key: target.key } : {}),
    modelControl: { ...scope, action, proof, requestId, ...(parent ? { parent: parent.proof } : {}), ...extra } });
  const record = { scope, proof, requestId, binding: input.binding, key: target.key, parent: parent?.proof, pid: process.pid };
  const persist = changes => atomicWrite(file, Object.assign(record, changes));
  await withGuard(files, () => {
    requireOwnership(readState(files), session, input.binding);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (existsSync(file)) throw new Error("A previous model dispatch must settle before another attempt.");
    persist({});
  });
  let reserved = false, acknowledged = false, started = false, terminal = false;
  let observed = null, permitted = false, revoked = false;
  const toolEvidence = createClaudeToolEvidence();
  try {
    trace?.update("reserve");
    const reservation = await control("reserve");
    acknowledged = true;
    if (parent && reservation.state === "done") {
      const saved = JSON.parse(readFileSync(resultFile(reservation.completedId), "utf8"));
      if (!isDeepStrictEqual(saved.binding, input.binding) || !isDeepStrictEqual(saved.entry, scope.entry) || saved.actor !== actor
        || saved.result?.model !== reservation.observedModel || !saved.result.done) throw new Error("The recorded role result could not be verified on this checkout.");
      return saved.result;
    }
    if (reservation.state !== "reserved" || reservation.replay || !isModelTarget(reservation.target)) throw new Error("No new role launch was granted.");
    reserved = true;
    persist({ reserved: true });
    const client = reservation.target.client;
    trace?.selected(client, reservation.target.model);
    const handle = { proof, client, model: reservation.target.model, diagnostics, onAccepted: trace?.accepted, onPhase: trace?.update,
      async write(name, callId, send, signal) {
        if (revoked || record.pendingWrite) throw new Error("An earlier role operation must settle.");
        persist({ pendingWrite: { name, callId } });
        return sendModelWrite(send, () => persist({ pendingWrite: null }), () => !signal?.aborted && !revoked);
      },
      async admit(actual, resolved) {
        if (revoked) throw new Error("The model attempt has been stopped.");
        trace?.observed(actual);
        await control("activate", { observedModel: actual, ...(resolved ? { resolvedModel: resolved } : {}) });
        observed = actual; permitted = true;
      },
      admitTool(id, name, args) {
        if (!permitted || revoked) throw new Error("Model tool evidence is unavailable.");
        toolEvidence.announce(id, name, args);
      },
      revoke() { permitted = false; revoked = true; toolEvidence.close(); },
      async authorize(name, args, message) {
        if (client === "claude") await toolEvidence.consume(message.params._meta?.["claudecode/toolUseId"], "mcp__harness__" + name, args);
        if (!permitted || !observed || revoked || record.pendingWrite) throw new Error("Model selection has not been confirmed.");
        const terminalOutcome = name === "agent_next" && ["ok", "failed", "blocked"].includes(args.outcome);
        if (!terminalOutcome && name !== "pipeline_next") {
          const checked = await control("check");
          if (checked.state === "advanced" && actor === "main-loop") return null;
          if (checked.state !== "running") throw new Error("Model execution is no longer active.");
        }
        if (!permitted || revoked) throw new Error("Model selection changed.");
        return { ...proof, callId: callIdentity(client === "claude" ? message.params._meta["claudecode/toolUseId"] : message.id) };
      },
      started() { persist({ started: true }); started = true; trace?.sent(); },
      settled() { terminal = true; persist({ terminal: true }); },
    };
    const result = await work(handle);
    if (result.model !== observed || !terminal || record.pendingWrite) throw new Error("Model completion is unconfirmed.");
    if (parent && result.done) {
      mkdirSync(results, { recursive: true, mode: 0o700 });
      atomicWrite(resultFile(proof.id), { actor, entry: scope.entry, binding: input.binding, result });
    }
    trace?.update("record-outcome");
    const finish = { state: result.done ? "done" : "paused" };
    persist({ finish });
    await control("finish", finish);
    reserved = false;
    return result;
  } catch (error) {
    trace?.fail(error);
    if (!reserved && error instanceof McpDomainError) acknowledged = true;
    if (reserved && !record.finish) {
      const state = record.pendingWrite || (started && !terminal) ? "uncertain" : "failed";
      const reason = state === "uncertain" ? "completion" : error.code === "model-unavailable" ? "model"
        : error.code === "ENOENT" || /install|package|runtime is missing/i.test(error.message) ? "installation"
        : /scope|permission|ownership/i.test(error.message) ? "permission" : "failed";
      persist({ finish: { state, reason } });
      const finish = await control("finish", record.finish).catch(() => null);
      if (finish?.state === state && state !== "uncertain") reserved = false;
    }
    if (error instanceof McpDomainError) throw new Error(error.body.error);
    throw error;
  } finally {
    if (!acknowledged || reserved) persist({ released: true });
    if (acknowledged && !reserved) await withGuard(files, () => {
      if (existsSync(file) && JSON.parse(readFileSync(file, "utf8")).requestId === requestId) unlinkSync(file);
    });
  }
}
