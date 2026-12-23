import { parseBearer } from "../lib/tokens/format.mjs";
import { pluginVersionHeader } from "./plugin-version-header.mjs";

export const CREDENTIAL_RENEW_MS = 60 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const PARENT_REFUSED = new Set([401, 403]);

export async function requestRunnerCredential({ server, token, explicitLoopbackServer }, signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)) {
  const response = await fetch(`${server}/api/runner/credential`, { method: "POST", redirect: "error", signal,
    headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...pluginVersionHeader(server, undefined, explicitLoopbackServer) } });
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw Object.assign(new Error(`Runner credential refused (HTTP ${response.status})`), { status: response.status });
  }
  let body;
  try { body = await response.json(); } catch { body = null; }
  const expiresAt = Date.parse(body?.expiresAt);
  if (!parseBearer(`Bearer ${body?.token}`) || body.token === token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new Error("Invalid runner credential response");
  }
  return { token: body.token, expiresAt: body.expiresAt };
}

export function credentialKeeper(target, { runLimit, log = () => {}, request = requestRunnerCredential, now = Date.now }) {
  const renewBefore = Math.max(CREDENTIAL_RENEW_MS, 2 * runLimit);
  let current = null;
  const left = () => Date.parse(current.expiresAt) - now();
  return async () => {
    if (current !== null && left() >= renewBefore) return current;
    try { current = await request(target); }
    catch (error) {
      if (PARENT_REFUSED.has(error?.status)) current = null;
      if (current === null || left() <= runLimit) throw error;
      log(`runner credential renewal failed, keeping the current credential for this run: ${error?.message ?? error}`);
    }
    return current;
  };
}
