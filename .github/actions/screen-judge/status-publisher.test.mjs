import assert from "node:assert/strict";
import test from "node:test";
import { CONTEXT } from "./shadow-policy.mjs";
import { RERUN_CONTEXT, SCREEN_REPOSITORY, requireBotId, createStatusPublisher } from "./status-publisher.mjs";

const repo = SCREEN_REPOSITORY;
const head = "a".repeat(40);
const botId = 123456;
const creator = { id: botId, type: "Bot", login: "screen-verdict[bot]" };
const token = "mock-installation-token";
const url = `https://github.com/${repo}/actions/runs/100`;
const value = { state: "success", description: "Verified screen verdict", url };
const credential = () => ({ token, expiresAt: Date.now() + 60000, revoke: async () => {} });

test("the publisher requests a repository-limited credential for each exact context and uses only the HTTPS status endpoint", async () => {
  const scopes = [], calls = [], revoked = [];
  const publisher = createStatusPublisher({ repo, botId,
    getInstallationToken: async scope => { scopes.push(scope); return { ...credential(), revoke: async () => revoked.push(scope.context) }; },
    request: async (endpoint, options) => {
      const body = JSON.parse(options.body);
      calls.push({ endpoint, method: options.method, redirect: options.redirect, authorization: options.headers.Authorization, body });
      return { status: 201, json: async () => ({ ...body, creator }) };
    },
  });
  await publisher.post(head, { ...value, context: "check" }, url);
  await publisher.postIntent(head, { ...value, state: "pending", context: "check" });
  assert.deepEqual(scopes, [CONTEXT, RERUN_CONTEXT].map(context => ({ repository: repo, permissions: { statuses: "write", metadata: "read" }, head, context })));
  assert.deepEqual(calls, [CONTEXT, RERUN_CONTEXT].map((context, i) => ({ endpoint: `https://api.github.com/repos/${repo}/statuses/${head}`,
    method: "POST", redirect: "error", authorization: `Bearer ${token}`,
    body: { context, state: i === 0 ? "success" : "pending", description: value.description, target_url: url } })));
  await assert.rejects(publisher.post("dev", value, url), /Invalid status commit/);
  await assert.rejects(publisher.post(head, value, "https://github.com/Other/repo/actions/runs/100"), /Invalid screen status run link/);
  assert.equal(calls.length, 2);
  assert.equal(scopes.length, 2);
  assert.deepEqual(revoked, [CONTEXT, RERUN_CONTEXT]);
});

test("wrong author, unexpected response fields, HTTP failure and token failures cannot confirm a publication or disclose secrets", async () => {
  for (const options of [
    { getInstallationToken: async () => { throw new Error(token); }, message: /token request failed/, noCredential: true },
    { getInstallationToken: async () => ({ ...credential(), expiresAt: Date.now() - 1 }), message: /short-lived installation token/ },
    { getInstallationToken: async () => ({ ...credential(), expiresAt: Date.now() + 7200000 }), message: /short-lived installation token/ },
    { request: async () => { throw new Error(token); }, message: /status request failed/ },
    { request: async () => ({ status: 401, json: async () => { throw new Error(token); } }), message: /status request failed/ },
    ...[{ id: botId + 1, type: "Bot" }, { id: botId, type: "User" }, { type: "Bot" }, { id: botId, type: "Bot", login: "github-actions[bot]" }]
      .map(creator => ({ request: async (_, options) => ({ status: 201, json: async () => ({ ...JSON.parse(options.body), creator }) }), message: /response could not be confirmed/ })),
    { request: async (_, options) => ({ status: 201, json: async () => ({ ...JSON.parse(options.body), creator, state: "pending" }) }), message: /response could not be confirmed/ },
  ]) {
    let requests = 0, revoked = 0;
    const publisher = createStatusPublisher({ repo, botId, getInstallationToken: async () => {
      const issued = await (options.getInstallationToken ?? credential)();
      return { ...issued, revoke: async () => { revoked++; await issued.revoke(); } };
    },
      request: async (...args) => { requests++; return options.request(...args); } });
    await assert.rejects(publisher.post(head, value, url), error => {
      assert.match(error.message, options.message);
      assert.doesNotMatch(error.stack, new RegExp(token));
      return true;
    });
    assert.equal(requests, options.request ? 1 : 0);
    assert.equal(revoked, options.noCredential ? 0 : 1);
  }
});

test("a confirmed status followed by an unconfirmed credential revocation reports failure without leaking the token", async () => {
  let writes = 0, revoked = 0;
  const publisher = createStatusPublisher({ repo, botId,
    getInstallationToken: async () => ({ ...credential(), revoke: async () => { revoked++; throw new Error(token); } }),
    request: async (_, options) => { writes++; return { status: 201, json: async () => ({ ...JSON.parse(options.body), creator }) }; } });
  await assert.rejects(publisher.post(head, value, url), error => {
    assert.match(error.message, /token revocation was not confirmed/);
    assert.doesNotMatch(error.stack, new RegExp(token));
    return true;
  });
  assert.equal(writes, 1);
  assert.equal(revoked, 1);
});

test("publisher configuration requires a dedicated bot and the exact repository", () => {
  assert.equal(requireBotId(botId), botId);
  for (const id of [undefined, "", 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, 41898282]) {
    assert.throws(() => requireBotId(id), /dedicated screen publisher bot user ID/);
  }
  assert.throws(() => createStatusPublisher({ repo: "Other/repo", botId, getInstallationToken: credential }), /Stagekeeper repository/);
});
