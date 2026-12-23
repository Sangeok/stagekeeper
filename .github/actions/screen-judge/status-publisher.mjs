import { CONTEXT } from "./shadow-policy.mjs";

export const SCREEN_REPOSITORY = "Sangeok/stagekeeper";
export const REBASELINE_CONTEXT = "stagekeeper/screen-rebaseline-intent";
export const RERUN_CONTEXT = "stagekeeper/screen-rerun-intent";
const ACTIONS_BOT_USER_ID = 41898282;

export const PRIVATE_KEY_ENV = "SCREEN_VERDICT_APP_PRIVATE_KEY";

export function consumePrivateKey(env) {
  const pem = env[PRIVATE_KEY_ENV];
  delete env[PRIVATE_KEY_ENV];
  return pem;
}

export function assertOrdinaryWorker(env) {
  if (Object.hasOwn(env, PRIVATE_KEY_ENV)) {
    consumePrivateKey(env);
    throw new Error("Dedicated screen publisher private key is forbidden in an ordinary screen worker");
  }
}

export function workerEnvironment(env) {
  const clean = { ...env };
  delete clean[PRIVATE_KEY_ENV];
  delete clean.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  delete clean.ACTIONS_ID_TOKEN_REQUEST_URL;
  return clean;
}

export function requireBotId(id) {
  if (!Number.isSafeInteger(id) || id <= 0 || id === ACTIONS_BOT_USER_ID)
    throw new Error("A dedicated screen publisher bot user ID is required");
  return id;
}

export function trustedStatus(status, botId) {
  requireBotId(botId);
  return status?.creator?.type === "Bot" && status.creator.id === botId && status.creator.login !== "github-actions[bot]";
}

export class StatusPublicationError extends Error {}

export function createStatusPublisher({ repo, botId, getInstallationToken, request = fetch, verifyCurrent }) {
  if (repo !== SCREEN_REPOSITORY) throw new Error("Screen publication requires the Stagekeeper repository");
  requireBotId(botId);
  if (typeof getInstallationToken !== "function") throw new Error("Dedicated screen publisher installation token provider is not configured");

  async function publish(context, head, value, url) {
    if (typeof head !== "string" || !/^[a-f0-9]{40}$/.test(head)) throw new StatusPublicationError("Invalid status commit");
    const body = { context, state: value.state, description: value.description, target_url: url };
    if (!["success", "failure", "error", "pending"].includes(body.state) ||
        typeof body.description !== "string" || !body.description || body.description.length > 140 ||
        typeof url !== "string" || !url || url.length > 255) throw new StatusPublicationError("Invalid screen status payload");
    const target = URL.parse(url);
    if (!target || target.origin !== "https://github.com" || target.username || target.password || target.hash || target.href !== url ||
        !/^\/Sangeok\/stagekeeper\/actions\/runs\/[1-9]\d*$/.test(target.pathname))
      throw new StatusPublicationError("Invalid screen status run link");

    let credential;
    try {
      credential = await getInstallationToken({ repository: SCREEN_REPOSITORY,
        permissions: { statuses: "write", metadata: "read" }, head, context });
    } catch {
      throw new StatusPublicationError("Dedicated screen publisher token request failed");
    }
    try {
      const now = Date.now();
      if (typeof credential?.token !== "string" || !/^[A-Za-z0-9._-]+$/.test(credential.token) ||
          !Number.isSafeInteger(credential.expiresAt) || credential.expiresAt <= now || credential.expiresAt > now + 3600000 ||
          typeof credential.revoke !== "function")
        throw new StatusPublicationError("Dedicated screen publisher requires a short-lived installation token and revocation");

      if (verifyCurrent) await verifyCurrent();

      let saved;
      try {
        const response = await request(`https://api.github.com/repos/${SCREEN_REPOSITORY}/statuses/${head}`, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(25000),
          headers: { Authorization: `Bearer ${credential.token}`, Accept: "application/vnd.github+json",
            "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28" },
          body: JSON.stringify(body),
        });
        if (response.status !== 201) throw new Error("Unexpected response");
        saved = await response.json();
      } catch {
        throw new StatusPublicationError("Dedicated screen publisher status request failed");
      }
      if (!trustedStatus(saved, botId) || Object.entries(body).some(([field, expected]) => saved[field] !== expected))
        throw new StatusPublicationError("Dedicated screen publisher status response could not be confirmed");
    } finally {
      if (typeof credential?.revoke === "function") {
        try { await credential.revoke(); }
        catch { throw new StatusPublicationError("Dedicated screen publisher token revocation was not confirmed"); }
      }
    }
  }

  return Object.freeze({ botId,
    post: (head, value, url) => publish(CONTEXT, head, value, url),
    postRebaseline: (head, value) => publish(REBASELINE_CONTEXT, head, value, value.url),
    postIntent: (head, value) => publish(RERUN_CONTEXT, head, value, value.url),
  });
}
