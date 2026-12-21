import { readFileSync } from "node:fs";

const LOOPBACK_SERVER = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?(?:\/[^?#\\\s]*)?$/i;
const RELEASE_VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const CODEX_MANIFEST = new URL("../.codex-plugin/plugin.json", import.meta.url);
const CLAUDE_MANIFEST = new URL("../.claude-plugin/plugin.json", import.meta.url);

export function isExplicitLoopbackServer(server) {
  if (typeof server !== "string" || !LOOPBACK_SERVER.test(server)) return false;
  try {
    new URL(server);
    return true;
  } catch {
    return false;
  }
}

function manifestVersion(manifest) {
  try {
    const version = JSON.parse(readFileSync(manifest, "utf8"))?.version;
    return typeof version === "string" && RELEASE_VERSION.test(version) ? version : null;
  } catch (error) {
    return error?.code === "ENOENT" ? undefined : null;
  }
}

function installedVersion(client) {
  if (client === "codex") return manifestVersion(CODEX_MANIFEST);
  if (client === "claude") return manifestVersion(CLAUDE_MANIFEST);
  if (client !== undefined && client !== null) return null;

  const codex = manifestVersion(CODEX_MANIFEST);
  const claude = manifestVersion(CLAUDE_MANIFEST);
  if (codex === undefined) return claude;
  if (claude === undefined || claude === codex) return codex;
  return null;
}

export function pluginVersionHeader(server, client, explicitLoopbackServer = true) {
  if (process.env.STAGEKEEPER_LOCAL_OPERATIONS !== "1" || explicitLoopbackServer !== true || !isExplicitLoopbackServer(server)) return {};
  const version = installedVersion(client);
  return version ? { "X-Stagekeeper-Plugin-Version": version } : {};
}
