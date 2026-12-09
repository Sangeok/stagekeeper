import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import { CREDENTIAL_RENEW_MS, credentialKeeper, requestRunnerCredential } from "./runner-credential.mjs";

const TOKEN = "hu_" + "r".repeat(43);
const DELEGATED = "hu_" + "d".repeat(43);
const HOUR_MS = 60 * 60_000;
const later = hours => new Date(Date.now() + hours * HOUR_MS).toISOString();

async function serve(t, handler) {
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body });
    handler(request, response);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  return { server: `http://127.0.0.1:${server.address().port}`, requests };
}
const reply = (status, body) => (_request, response) => {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
};

it("returns the credential the server issues for the runner's own token", async t => {
  const expiresAt = later(24);
  const f = await serve(t, reply(200, { token: DELEGATED, expiresAt }));
  assert.deepEqual(await requestRunnerCredential({ server: f.server, token: TOKEN }), { token: DELEGATED, expiresAt });
  assert.deepEqual(f.requests, [{ method: "POST", url: "/api/runner/credential", authorization: `Bearer ${TOKEN}`, body: "" }]);
});

it("throws when the server refuses, fails or answers with something other than a fresh user token", async t => {
  for (const handler of [
    reply(401, { error: "bearer token required" }), reply(403, { error: "A runner credential cannot issue another credential." }),
    reply(429, { error: "rate limited" }), reply(500, { error: "internal" }),
    reply(200, { token: "hs_" + "d".repeat(43), expiresAt: later(24) }), reply(200, { token: TOKEN, expiresAt: later(24) }),
    reply(200, { token: DELEGATED, expiresAt: "tomorrow" }), reply(200, { token: DELEGATED, expiresAt: later(-1) }), reply(200, { token: DELEGATED }),
    (_request, response) => { response.writeHead(200, { "Content-Type": "application/json" }); response.end("not json"); },
  ]) {
    const f = await serve(t, handler);
    await assert.rejects(requestRunnerCredential({ server: f.server, token: TOKEN }));
  }
});

it("throws when the server cannot be reached", async t => {
  const f = await serve(t, (request) => request.socket.destroy());
  await assert.rejects(requestRunnerCredential({ server: f.server, token: TOKEN }));
  const closed = createServer();
  await new Promise(resolve => closed.listen(0, "127.0.0.1", resolve));
  const port = closed.address().port;
  await new Promise(resolve => closed.close(resolve));
  await assert.rejects(requestRunnerCredential({ server: `http://127.0.0.1:${port}`, token: TOKEN }));
});

it("keeps a credential while it has the renewal margin left and asks again below it", async () => {
  let clock = Date.parse("2026-12-05T00:00:00.000Z");
  const issued = [];
  const request = async target => { issued.push(target); return { token: DELEGATED, expiresAt: new Date(clock + 3 * HOUR_MS).toISOString() }; };
  const target = { server: "https://stagekeeper.invalid", token: TOKEN };
  const credential = credentialKeeper(target, { runLimit: 10 * 60_000, request, now: () => clock });
  assert.equal(CREDENTIAL_RENEW_MS, HOUR_MS) ;
  assert.equal((await credential()).token, DELEGATED);
  clock += 2 * HOUR_MS;
  await credential();
  assert.deepEqual(issued, [target]);
  clock += 1;
  await credential();
  assert.equal(issued.length, 2);
});

it("starts renewing once less than twice the run limit remains when that is longer than the margin", async () => {
  let clock = Date.parse("2026-12-05T00:00:00.000Z");
  let issued = 0;
  const request = async () => { issued++; return { token: DELEGATED, expiresAt: new Date(clock + 5 * HOUR_MS).toISOString() }; };
  const credential = credentialKeeper({ server: "https://stagekeeper.invalid", token: TOKEN }, { runLimit: 2 * HOUR_MS, request, now: () => clock });
  await credential();
  clock += HOUR_MS;
  await credential();
  assert.equal(issued, 1) ;
  clock += 1;
  await credential();
  assert.equal(issued, 2);
});

const RENEWAL_FAILURES = {
  401: reply(401, { error: "bearer token required" }),
  403: reply(403, { error: "A runner credential cannot issue another credential." }),
  429: reply(429, { error: "rate limited" }),
  500: reply(500, { error: "internal" }),
  network: request => request.socket.destroy(),
  "bad body": (_request, response) => { response.writeHead(200, { "Content-Type": "application/json" }); response.end("not json"); },
};
const PASSING = ["429", "500", "network", "bad body"];

async function renewing(t, { left, runLimit = HOUR_MS, answers }) {
  const handlers = [reply(200, { token: DELEGATED, expiresAt: new Date(Date.now() + left).toISOString() }), ...answers];
  const f = await serve(t, (request, response) => (handlers.length > 1 ? handlers.shift() : handlers[0])(request, response));
  const logs = [];
  const credential = credentialKeeper({ server: f.server, token: TOKEN }, { runLimit, log: line => logs.push(line) });
  return { ...f, logs, credential, first: await credential() };
}

it("keeps the current credential for this run when renewal fails for a passing reason with more than a run left, and asks again next time", async t => {
  for (const kind of PASSING) {
    const f = await renewing(t, { left: 1.5 * HOUR_MS, answers: [RENEWAL_FAILURES[kind]] });

    assert.deepEqual(await f.credential(), f.first, kind);
    assert.equal(f.logs.length, 1, kind);
    assert.match(f.logs[0], /renewal failed/, kind);
    assert.ok(f.logs.every(line => !line.includes(TOKEN) && !line.includes(DELEGATED)), kind);
    assert.deepEqual(await f.credential(), f.first, kind);
    assert.equal(f.requests.length, 3, kind);
  }
});

it("fails renewal when the server refuses the runner's own token, even with time left, and keeps nothing to fall back on", async t => {
  for (const status of ["401", "403"]) {
    const f = await renewing(t, { left: 1.5 * HOUR_MS, answers: [RENEWAL_FAILURES[status], RENEWAL_FAILURES[500]] });

    await assert.rejects(f.credential(), new RegExp(`HTTP ${status}`));
    await assert.rejects(f.credential(), /HTTP 500/);
    assert.deepEqual(f.logs, []);
  }
});

it("fails renewal for any reason when the current credential would not last a run", async t => {
  for (const kind of Object.keys(RENEWAL_FAILURES)) {
    const f = await renewing(t, { left: 0.5 * HOUR_MS, answers: [RENEWAL_FAILURES[kind]] });

    await assert.rejects(f.credential(), undefined, kind);
    assert.deepEqual(f.logs, [], kind);
  }
});

it("fails without a credential when the first request fails for a passing reason, and asks again on the next call", async t => {
  for (const kind of PASSING) {
    const handlers = [RENEWAL_FAILURES[kind], reply(200, { token: DELEGATED, expiresAt: later(24) })];
    const f = await serve(t, (request, response) => (handlers.length > 1 ? handlers.shift() : handlers[0])(request, response));
    const credential = credentialKeeper({ server: f.server, token: TOKEN }, { runLimit: HOUR_MS });

    await assert.rejects(credential(), undefined, kind);
    assert.equal((await credential()).token, DELEGATED, kind);
    assert.equal(f.requests.length, 2, kind);
  }
});
