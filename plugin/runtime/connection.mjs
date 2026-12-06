import { readStoredConnection } from "./device-store.mjs";

export const DEFAULT_SERVER = "https://stagekeeper.dev";

const present = value => typeof value === "string" && value.trim().length > 0;

export function serverUrl(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Invalid HARNESS_SERVER URL");
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/api\/mcp(?:\/owner)?$/, "");
  return url.href.replace(/\/+$/, "");
}

function sameServer(left, right) {
  try { return serverUrl(left) === serverUrl(right); } catch { return false; }
}

export function resolveConnection({ server, env = process.env, stored, mcpServer } = {}) {
  const delegated = env.HARNESS_BINDING_TOKEN_HASH !== undefined;
  const store = delegated ? { token: null, server: null } : stored ?? readStoredConnection();
  const [target, serverSource] = present(server) ? [server, "flag"]
    : present(env.HARNESS_SERVER) ? [env.HARNESS_SERVER, "env"]
      : present(store.server) ? [store.server, "store"]
        : present(mcpServer) ? [mcpServer, "mcp"]
          : [DEFAULT_SERVER, "default"];
  const paired = Boolean(store.token) && sameServer(target, store.server);
  const environmentToken = present(env.HARNESS_TOKEN) && env.HARNESS_TOKEN !== store.token ? env.HARNESS_TOKEN : null;
  const token = paired ? store.token : environmentToken;
  return { token, tokenSource: paired ? "store" : token ? "env" : null, server: target, serverSource };
}
