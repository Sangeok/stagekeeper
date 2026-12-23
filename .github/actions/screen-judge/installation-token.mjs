import { createPrivateKey, sign } from "node:crypto";
import { CONTEXT } from "./shadow-policy.mjs";
import { REBASELINE_CONTEXT, RERUN_CONTEXT, SCREEN_REPOSITORY, requireBotId } from "./status-publisher.mjs";

export const SCREEN_REPOSITORY_ID = 1350406315;
export const SCREEN_REPOSITORY_OWNER_ID = 103489700;
const OWNER = "Sangeok";
export const SCREEN_APP_IDENTITY = Object.freeze({
  slug: "stagekeeper-screen-verdict", appId: 6323071, installationId: 195526281, botId: 371746115,
});
const PERMISSIONS = Object.freeze({ statuses: "write", metadata: "read" });
const API = "https://api.github.com";
const safeId = value => Number.isSafeInteger(value) && value > 0;
const safeToken = value => typeof value === "string" && /^[A-Za-z0-9._-]+$/.test(value);
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");

class InstallationTokenError extends Error {}

export function createPrivateKeySigner(pem) {
  if (typeof pem !== "string" || !pem.trim()) throw new InstallationTokenError("Dedicated screen publisher private key is not configured");
  let key;
  try {
    key = createPrivateKey({ key: pem, format: "pem" });
    if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048) throw new Error();
  } catch {
    throw new InstallationTokenError("Dedicated screen publisher private key is invalid");
  }
  return input => sign("RSA-SHA256", Buffer.from(input), key).toString("base64url");
}

function exactPermissions(permissions) {
  return permissions && Object.keys(permissions).length === 2 && permissions.statuses === "write" && permissions.metadata === "read";
}

function ownerMatches(owner) {
  return owner?.id === SCREEN_REPOSITORY_OWNER_ID && owner.login === OWNER && owner.type === "User";
}

function repositoryMatches(repository) {
  return repository?.id === SCREEN_REPOSITORY_ID && repository.full_name === SCREEN_REPOSITORY && ownerMatches(repository.owner);
}

function onlyStagekeeper(repositories) {
  return Array.isArray(repositories) && repositories.length === 1 && repositoryMatches(repositories[0]);
}

function requireScope(scope) {
  if (scope?.repository !== SCREEN_REPOSITORY || !exactPermissions(scope.permissions) ||
      ![CONTEXT, RERUN_CONTEXT, REBASELINE_CONTEXT].includes(scope.context) || typeof scope.head !== "string" || !/^[a-f0-9]{40}$/.test(scope.head))
    throw new InstallationTokenError("Installation token request exceeds the screen publisher scope");
}

async function appJwt(identity, signJwt) {
  const now = Math.floor(Date.now() / 1000);
  const input = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 60, exp: now + 540, iss: String(identity.appId) })}`;
  let signature;
  try {
    signature = await signJwt(input);
  } catch {
    throw new InstallationTokenError("Dedicated screen publisher JWT signing failed");
  }
  if (typeof signature !== "string" || !/^[A-Za-z0-9_-]+$/.test(signature) ||
      Buffer.from(signature, "base64url").toString("base64url") !== signature || Buffer.from(signature, "base64url").length < 256)
    throw new InstallationTokenError("Dedicated screen publisher JWT signature is invalid");
  return `${input}.${signature}`;
}

function githubRequest(request) {
  return async function call(path, credential, { method = "GET", expected = 200, body, failure }) {
    try {
      const response = await request(`${API}${path}`, { method, redirect: "error", signal: AbortSignal.timeout(25000),
        headers: { Authorization: `Bearer ${credential}`, Accept: "application/vnd.github+json",
          "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28", "Cache-Control": "no-cache" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (response.status !== expected) throw new Error("Unexpected response");
      if (expected !== 204) return await response.json();
    } catch {
      throw new InstallationTokenError(failure);
    }
  };
}

function issuer({ signJwt, request = fetch }) {
  const pinned = SCREEN_APP_IDENTITY;
  if (!safeId(pinned.appId) || !safeId(pinned.installationId))
    throw new InstallationTokenError("Dedicated screen publisher app and installation identity must be configured");
  requireBotId(pinned.botId);
  if (typeof signJwt !== "function") throw new InstallationTokenError("Dedicated screen publisher signer is not configured");
  const call = githubRequest(request);

  async function issue() {
    const jwt = await appJwt(pinned, signJwt);
    const app = await call("/app", jwt, { failure: "Could not authenticate the screen publisher app" });
    if (app?.id !== pinned.appId || app.slug !== pinned.slug || !ownerMatches(app.owner) || !exactPermissions(app.permissions))
      throw new InstallationTokenError("Authenticated screen publisher app identity or permissions do not match");
    const installation = await call(`/repos/${SCREEN_REPOSITORY}/installation`, jwt,
      { failure: "Could not authenticate the screen publisher repository installation" });
    if (installation?.id !== pinned.installationId || installation.app_id !== pinned.appId || installation.app_slug !== pinned.slug ||
        !ownerMatches(installation.account) || installation.target_id !== SCREEN_REPOSITORY_OWNER_ID || installation.target_type !== "User" ||
        installation.repository_selection !== "selected" || installation.suspended_at !== null || installation.suspended_by !== null ||
        !exactPermissions(installation.permissions))
      throw new InstallationTokenError("Screen publisher installation identity, selection or permissions do not match");

    const result = await call(`/app/installations/${pinned.installationId}/access_tokens`, jwt, { method: "POST", expected: 201,
      body: { repository_ids: [SCREEN_REPOSITORY_ID], permissions: PERMISSIONS }, failure: "Screen publisher installation token issuance was not confirmed" });
    const token = result?.token;
    if (!safeToken(token)) throw new InstallationTokenError("Screen publisher installation token is missing or malformed");
    const revoke = () => call("/installation/token", token, { method: "DELETE", expected: 204,
      failure: "Screen publisher installation token revocation was not confirmed" });
    try {
      const expiresAt = typeof result.expires_at === "string" ? Date.parse(result.expires_at) : NaN;
      const now = Date.now();
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 3600000 ||
          result.repository_selection !== "selected" || !exactPermissions(result.permissions) || !onlyStagekeeper(result.repositories))
        throw new InstallationTokenError("Issued screen publisher token scope or expiry does not match");
      const repositories = await call("/installation/repositories?per_page=100", token, { failure: "Could not verify screen publisher token repository scope" });
      if (repositories?.total_count !== 1 || !onlyStagekeeper(repositories.repositories))
        throw new InstallationTokenError("Screen publisher token repository scope does not match");
      const login = `${pinned.slug}[bot]`;
      const bot = await call(`/users/${encodeURIComponent(login)}`, token, { failure: "Could not verify screen publisher bot identity" });
      if (bot?.id !== pinned.botId || bot.login !== login || bot.type !== "Bot")
        throw new InstallationTokenError("Screen publisher bot identity does not match");
      return Object.freeze({ token, expiresAt, revoke });
    } catch (error) {
      await revoke();
      throw error;
    }
  }
  return { pinned, issue };
}

export function createInstallationTokenProvider(options) {
  const { issue } = issuer(options);
  return async scope => {
    requireScope(scope);
    return await issue();
  };
}

export async function authenticateScreenPublisher(options) {
  const { pinned, issue } = issuer(options);
  const credential = await issue();
  try {
    return { appId: pinned.appId, installationId: pinned.installationId, botId: pinned.botId, slug: pinned.slug,
      repository: SCREEN_REPOSITORY, repositoryId: SCREEN_REPOSITORY_ID, ownerId: SCREEN_REPOSITORY_OWNER_ID, permissions: { ...PERMISSIONS },
      expiresAt: credential.expiresAt, revoked: true };
  } finally {
    await credential.revoke();
  }
}
