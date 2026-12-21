import { MODEL_ROUTING_PROTOCOL } from "../lib/execution/model-selection.mjs";
import os from "node:os";
import { RUNNER_HOST_MAX } from "../lib/execution/runner-contract.mjs";
import { pluginVersionHeader } from "./plugin-version-header.mjs";

const BODY_LIMIT = 64 * 1024;
export const NEXT_BEAT_MIN_MS = 60_000;
export const NEXT_BEAT_MAX_MS = 60 * 60_000;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nextBeat = (value) => Number.isInteger(value) && value > 0
  ? { nextBeatMs: Math.min(NEXT_BEAT_MAX_MS, Math.max(NEXT_BEAT_MIN_MS, value * 1000)) } : {};

export function runnerHost() {
  const name = os.hostname().trim().slice(0, RUNNER_HOST_MAX);
  return name.length > 0 ? name : "unknown";
}

export function modelCaller(session, client, mode) {
  return { protocol: MODEL_ROUTING_PROTOCOL, client, session, mode, host: runnerHost(), action: "advice" };
}

function retryAfter(header) {
  if (header === null) return 0;
  if (/^\d+(?:\.\d+)?$/.test(header)) return Number(header) * 1000;
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : 0;
}

async function readJson(response) {
  const text = await response.text();
  if (text.length > BODY_LIMIT) return null;
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * @param {{ server: string, token: string, project: string | null, client?: string, explicitLoopbackServer?: boolean }} target
 * @param {Record<string, unknown>} payload op·session과 op별 필드
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<
 *   | { kind: "ok", paused: boolean, stop: "plan" | null, nextBeatMs?: number, binding?: { session: string, client: string, mode: string, permission: string } }
 *   | { kind: "busy", holder: { client?: string, mode: string, host: string, seenAt: string } }
 *   | { kind: "replaced" }
 *   | { kind: "plan" }
 *   | { kind: "missing" }
 *   | { kind: "transient", retryAfter: number }
 *   | { kind: "refused", status: number, reason: string | null }>}
 */
export async function runnerCall(target, payload, { signal } = {}) {
  if (target.client === "codex") payload = { ...payload, client: "codex" };
  let response;
  try {
    response = await fetch(`${target.server}/api/runner`, { method: "POST", redirect: "manual", signal,
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${target.token}`, ...pluginVersionHeader(target.server, target.client, target.explicitLoopbackServer) },
      body: JSON.stringify({ ...payload, ...(target.project ? { project: target.project } : {}) }) });
  } catch {
    if (signal?.aborted) throw signal.reason;
    return { kind: "transient", retryAfter: 0 };
  }
  if (response.status === 404) { await response.body?.cancel().catch(() => {}); return { kind: "missing" }; }
  if (response.status === 408 || response.status === 429 || response.status >= 500) {
    await response.body?.cancel().catch(() => {});
    return { kind: "transient", retryAfter: response.status === 429 ? retryAfter(response.headers.get("retry-after")) : 0 };
  }
  let body;
  try { body = await readJson(response); }
  catch {
    if (signal?.aborted) throw signal.reason;
    return { kind: "transient", retryAfter: 0 };
  }
  if (response.status === 200 && isObject(body) && body.ok === true) {
    if (payload.client === "codex" && ["start", "beat"].includes(payload.op)) {
      const binding = body.binding;
      if (!isObject(binding) || binding.session !== payload.session || binding.client !== "codex"
        || binding.mode !== "resident" || binding.permission !== "scoped") {
        return { kind: "refused", status: 200, reason: "Codex resident binding was not confirmed by the server." };
      }
      return { kind: "ok", paused: body.paused === true, stop: body.stop === "plan" ? "plan" : null, ...nextBeat(body.nextBeatIn),
        binding: { session: binding.session, client: binding.client, mode: binding.mode, permission: binding.permission } };
    }
    return { kind: "ok", paused: body.paused === true, stop: body.stop === "plan" ? "plan" : null, ...nextBeat(body.nextBeatIn) };
  }
  const code = isObject(body) ? body.code : undefined;
  if (response.status === 409 && code === "RUNNER_BUSY" && isObject(body.holder)
    && typeof body.holder.mode === "string" && typeof body.holder.host === "string" && typeof body.holder.seenAt === "string") {
    return { kind: "busy", holder: { ...(typeof body.holder.client === "string" ? { client: body.holder.client } : {}), mode: body.holder.mode, host: body.holder.host, seenAt: body.holder.seenAt } };
  }
  if (response.status === 409 && code === "RUNNER_REPLACED") return { kind: "replaced" };
  if (response.status === 403 && code === "PLAN_REQUIRED") return { kind: "plan" };
  return { kind: "refused", status: response.status, reason: isObject(body) && typeof body.error === "string" ? body.error : null };
}

export async function runnerCallWithin(target, payload, timeoutMs) {
  const signal = AbortSignal.timeout(Math.max(1, Math.ceil(timeoutMs)));
  try { return await runnerCall(target, payload, { signal }); }
  catch { return { kind: "transient", retryAfter: 0 }; }
}
