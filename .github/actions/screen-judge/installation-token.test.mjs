import assert from "node:assert/strict";
import test from "node:test";
import { authenticateScreenPublisher, createInstallationTokenProvider, SCREEN_APP_IDENTITY, SCREEN_REPOSITORY_ID, SCREEN_REPOSITORY_OWNER_ID } from "./installation-token.mjs";
import { CONTEXT } from "./shadow-policy.mjs";
import { RERUN_CONTEXT, SCREEN_REPOSITORY } from "./status-publisher.mjs";

const identity = { slug: "stagekeeper-screen-verdict", appId: 6323071, installationId: 195526281, botId: 371746115 };
const permissions = { statuses: "write", metadata: "read" };
const owner = { id: SCREEN_REPOSITORY_OWNER_ID, login: "Sangeok", type: "User" };
const repository = { id: SCREEN_REPOSITORY_ID, full_name: SCREEN_REPOSITORY, owner };
const login = `${identity.slug}[bot]`;
const token = "mock-dedicated-installation-token";
const signature = Buffer.alloc(256, 37).toString("base64url");
const scope = { repository: SCREEN_REPOSITORY, permissions, context: CONTEXT, head: "a".repeat(40) };
const paths = ["/app", `/repos/${SCREEN_REPOSITORY}/installation`, `/app/installations/${identity.installationId}/access_tokens`,
  "/installation/repositories?per_page=100", `/users/${encodeURIComponent(login)}`, "/installation/token"];

function host(change = {}) {
  const calls = [], signed = [];
  const auth = {
    app: { id: identity.appId, slug: identity.slug, owner, permissions },
    installation: { id: identity.installationId, app_id: identity.appId, app_slug: identity.slug, account: owner,
      target_id: owner.id, target_type: "User", repository_selection: "selected", suspended_at: null, suspended_by: null, permissions },
    minted: { token, expires_at: new Date(Date.now() + 60000).toISOString(), permissions, repository_selection: "selected", repositories: [repository] },
    repositories: { total_count: 1, repositories: [repository] },
    bot: { login, id: identity.botId, type: "Bot" },
    ...change,
  };
  const signJwt = async input => {
    const parts = input.split(".");
    assert.equal(parts.length, 2);
    assert.equal(Buffer.from(parts[0], "base64url").toString(), '{"alg":"RS256","typ":"JWT"}');
    const payload = JSON.parse(Buffer.from(parts[1], "base64url"));
    assert.equal(payload.iss, String(identity.appId));
    assert.equal(payload.exp - payload.iat, 600);
    const now = Math.floor(Date.now() / 1000);
    assert.ok(payload.iat >= now - 62 && payload.iat <= now - 60);
    assert.equal(Buffer.from(JSON.stringify({ iat: payload.iat, exp: payload.exp, iss: payload.iss })).toString("base64url"), parts[1]);
    signed.push(input);
    return signature;
  };
  const request = async (url, options) => {
    assert.equal(new URL(url).origin, "https://api.github.com");
    assert.equal(options.redirect, "error");
    const path = url.slice("https://api.github.com".length), index = paths.indexOf(path);
    assert.notEqual(index, -1);
    calls.push(`${options.method} ${path}`);
    assert.equal(options.headers.Authorization, `Bearer ${index < 3 ? `${signed.at(-1)}.${signature}` : token}`);
    if (index === 2) assert.deepEqual(JSON.parse(options.body), { repository_ids: [SCREEN_REPOSITORY_ID], permissions });
    else assert.equal(options.body, undefined);
    if (change.failAt === index) throw new Error(token);
    const data = [auth.app, auth.installation, auth.minted, auth.repositories, auth.bot][index];
    return { status: index === 2 ? 201 : index === 5 ? 204 : 200, json: async () => structuredClone(data) };
  };
  return { auth, calls, signed, signJwt, request, options: { signJwt, request } };
}

const expectedCalls = paths.map((path, i) => `${i === 2 ? "POST" : i === 5 ? "DELETE" : "GET"} ${path}`);

test("authentication-only proof checks app and bot IDs, explicit token scope and expiry, revokes, and returns only metadata", async () => {
  const h = host();
  assert.deepEqual(SCREEN_APP_IDENTITY, identity);
  const proof = await authenticateScreenPublisher(h.options);
  assert.deepEqual(proof, { ...identity, repository: SCREEN_REPOSITORY, repositoryId: SCREEN_REPOSITORY_ID,
    ownerId: SCREEN_REPOSITORY_OWNER_ID, permissions, expiresAt: Date.parse(h.auth.minted.expires_at), revoked: true });
  assert.deepEqual(h.calls, expectedCalls);
  assert.equal(h.signed.length, 1);
  assert.doesNotMatch(JSON.stringify(proof), new RegExp(token));
});

test("the issuer denies broader repository, context, SHA or permissions before signing and issues for either screen status only", async () => {
  const h = host();
  const getInstallationToken = createInstallationTokenProvider(h.options);
  for (const change of [{ repository: "Other/repo" }, { context: "check" }, { head: "dev" }, { permissions: { ...permissions, contents: "read" } }]) {
    await assert.rejects(getInstallationToken({ ...scope, ...change }), /exceeds the screen publisher scope/);
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.signed, []);
  for (const context of [CONTEXT, RERUN_CONTEXT]) {
    const credential = await getInstallationToken({ ...scope, context });
    try {
      assert.equal(credential.token, token);
      assert.equal(credential.expiresAt, Date.parse(h.auth.minted.expires_at));
    } finally { await credential.revoke(); }
  }
  assert.deepEqual(h.calls, [...expectedCalls, ...expectedCalls]);
  assert.equal(h.signed.length, 2);
});

test("wrong app or installation identity, suspended installation and overbroad permission grants stop before issuance", async () => {
  const valid = host().auth;
  for (const app of [{ ...valid.app, id: 1 }, { ...valid.app, slug: "other-app" }, { ...valid.app, owner: { ...owner, id: 1 } },
    { ...valid.app, permissions: { ...permissions, contents: "read" } }]) {
    const h = host({ app });
    await assert.rejects(authenticateScreenPublisher(h.options), /app identity or permissions do not match/);
    assert.deepEqual(h.calls, expectedCalls.slice(0, 1));
  }
  for (const installation of [{ ...valid.installation, id: 1 }, { ...valid.installation, app_id: 1 },
    { ...valid.installation, app_slug: "other-app" }, { ...valid.installation, account: { ...owner, type: "Organization" } },
    { ...valid.installation, target_id: 1 }, { ...valid.installation, repository_selection: "all" },
    { ...valid.installation, suspended_at: "2026-12-21T00:00:00Z" }, { ...valid.installation, permissions: { metadata: "read", statuses: "read" } }]) {
    const h = host({ installation });
    await assert.rejects(authenticateScreenPublisher(h.options), /installation identity, selection or permissions do not match/);
    assert.deepEqual(h.calls, expectedCalls.slice(0, 2));
  }
});

test("a token with missing, expired or widened scope, an unverified repository list or a mismatched bot is revoked and never returned", async () => {
  const valid = host().auth;
  for (const minted of [{ ...valid.minted, expires_at: new Date(Date.now() - 1000).toISOString() },
    { ...valid.minted, expires_at: new Date(Date.now() + 7200000).toISOString() }, { ...valid.minted, expires_at: null },
    { ...valid.minted, repository_selection: "all" }, { ...valid.minted, repositories: [] },
    { ...valid.minted, repositories: [repository, { ...repository, id: 1 }] }, { ...valid.minted, repositories: [{ ...repository, id: 1 }] },
    { ...valid.minted, permissions: { ...permissions, contents: "read" } }]) {
    const h = host({ minted });
    await assert.rejects(authenticateScreenPublisher(h.options), /token scope or expiry does not match/);
    assert.deepEqual(h.calls, [...expectedCalls.slice(0, 3), expectedCalls[5]]);
  }
  const wrongList = host({ repositories: { total_count: 2, repositories: [repository] } });
  await assert.rejects(authenticateScreenPublisher(wrongList.options), /token repository scope does not match/);
  assert.deepEqual(wrongList.calls, [...expectedCalls.slice(0, 4), expectedCalls[5]]);
  for (const bot of [{ ...valid.bot, id: 1 }, { ...valid.bot, type: "User" }, { ...valid.bot, login: "other[bot]" }]) {
    const h = host({ bot });
    await assert.rejects(authenticateScreenPublisher(h.options), /bot identity does not match/);
    assert.deepEqual(h.calls, expectedCalls);
  }
});

test("signing, API and revocation failure details are redacted and an issued credential is revoked on post-issuance failure", async () => {
  for (const signJwt of [async () => { throw new Error(token); }, async () => "bad-signature"]) {
    const h = host();
    await assert.rejects(authenticateScreenPublisher({ ...h.options, signJwt }), error => {
      assert.match(error.message, /JWT signing failed|JWT signature is invalid/);
      assert.doesNotMatch(error.stack, new RegExp(token));
      return true;
    });
    assert.deepEqual(h.calls, []);
  }
  for (const failAt of [0, 1, 2, 3, 4, 5]) {
    const h = host({ failAt });
    await assert.rejects(authenticateScreenPublisher(h.options), error => {
      assert.match(error.message, /Could not authenticate|issuance was not confirmed|Could not verify|revocation was not confirmed/);
      assert.doesNotMatch(error.stack, new RegExp(token));
      return true;
    });
    assert.deepEqual(h.calls, failAt === 3 || failAt === 4 ? [...expectedCalls.slice(0, failAt + 1), expectedCalls[5]] : expectedCalls.slice(0, failAt + 1));
  }
});
