import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { ScreenPublicationConflict, createActionsPublisher } from "./actions-publisher.mjs";
import { SCREEN_APP_IDENTITY, SCREEN_REPOSITORY_ID, SCREEN_REPOSITORY_OWNER_ID } from "./installation-token.mjs";
import { journalStatus } from "./rerun-intent.mjs";
import { github, runScreenOperation } from "./shadow.mjs";
import { CONTEXT, basisKey } from "./shadow-policy.mjs";
import { PRIVATE_KEY_ENV, SCREEN_REPOSITORY } from "./status-publisher.mjs";

const repo = SCREEN_REPOSITORY, head = "a".repeat(40), base = "b".repeat(40), pr = 7;
const { appId, installationId, slug, botId } = SCREEN_APP_IDENTITY;
const owner = { id: SCREEN_REPOSITORY_OWNER_ID, login: "Sangeok", type: "User" };
const repository = { id: SCREEN_REPOSITORY_ID, full_name: repo, owner };
const bot = { id: botId, login: `${slug}[bot]`, type: "Bot" };
const permissions = { statuses: "write", metadata: "read" };
const pull = { number: pr, state: "open", draft: false, base: { ref: "dev", sha: base, repo: repository },
  head: { sha: head, repo: repository }, body: "Documentation only", changed_files: 1 };
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = keys.privateKey.export({ type: "pkcs1", format: "pem" });
const normalToken = "ordinary-job-token", token = "synthetic-installation-token";
const json = (value, status = 200) => ({ status, json: async () => structuredClone(value) });
const runUrl = id => `https://github.com/${repo}/actions/runs/${id}`;
const value = { state: "success", description: "Screen verdict: match" };
const intent = { phase: "recorded", pr, captureRun: 81, minimumAttempt: 2, controllerRun: 999, basis: basisKey(pull) };
const env = { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted", RUNNER_OS: "Linux", RUNNER_ARCH: "X64",
  GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_ID: String(SCREEN_REPOSITORY_ID), GITHUB_REPOSITORY_OWNER: owner.login,
  GITHUB_REPOSITORY_OWNER_ID: String(owner.id), GITHUB_EVENT_NAME: "push", GITHUB_REF_TYPE: "branch", GITHUB_JOB: "reconcile",
  GITHUB_REF: "refs/heads/dev", GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/screen-verdict-shadow.yml@refs/heads/dev`,
  GITHUB_SHA: base, GITHUB_WORKFLOW_SHA: base, GITHUB_RUN_ID: "1000", GITHUB_RUN_ATTEMPT: "1", GH_TOKEN: normalToken,
  [PRIVATE_KEY_ENV]: pem, ACTIONS_ID_TOKEN_REQUEST_TOKEN: "synthetic-oidc-token", ACTIONS_ID_TOKEN_REQUEST_URL: "synthetic-oidc-url" };
const controlled = { ...env, GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_JOB: "controlled-rerun", GITHUB_RUN_ID: "999",
  GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/screen-judge.yml@refs/heads/dev`, PR: String(pr), HEAD_SHA: head,
  CAPTURE_RUN: "81", CAPTURE_ATTEMPT: "1" };

function githubFixture(change = {}) {
  const calls = [], statuses = [], issued = [], revoked = [];
  let active;
  const request = async (url, options) => {
    assert.equal(new URL(url).origin, "https://api.github.com");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization === `Bearer ${normalToken}`, false);
    const path = url.slice("https://api.github.com".length);
    calls.push(path);
    if (["/app", `/repos/${repo}/installation`, `/app/installations/${installationId}/access_tokens`].includes(path)) {
      const [header, payload, signature] = options.headers.Authorization.slice(7).split(".");
      assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "RS256", typ: "JWT" });
      const claims = JSON.parse(Buffer.from(payload, "base64url"));
      assert.equal(claims.iss, String(appId));
      assert.equal(claims.exp - claims.iat, 600);
      assert.ok(Math.abs(Date.now()/1000 - claims.iat - 60) < 5);
      assert.equal(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), keys.publicKey, Buffer.from(signature, "base64url")), true);
      if (path === "/app") return json({ id: appId, slug, owner, permissions, ...change.app });
      if (path.endsWith("/installation")) return json({ id: installationId, app_id: appId, app_slug: slug, account: owner,
        target_id: owner.id, target_type: "User", repository_selection: "selected", suspended_at: null, suspended_by: null, permissions });
      assert.deepEqual(JSON.parse(options.body), { repository_ids: [SCREEN_REPOSITORY_ID], permissions });
      assert.equal(active, undefined);
      active = `${token}-${issued.length}`;
      issued.push(active);
      return json({ token: active, expires_at: new Date(Date.now()+60000).toISOString(), permissions,
        repository_selection: "selected", repositories: [repository] }, 201);
    }
    assert.equal(options.headers.Authorization, `Bearer ${active}`);
    if (path === "/installation/repositories?per_page=100") return json({ total_count: 1, repositories: [repository] });
    if (path === `/users/${encodeURIComponent(bot.login)}`) return json({ ...bot, ...change.bot });
    if (path === "/installation/token") {
      assert.equal(options.method, "DELETE");
      revoked.push(active);
      active = undefined;
      if (change.revokeError) throw new Error(token);
      return json(null, 204);
    }
    assert.match(path, /^\/repos\/Sangeok\/stagekeeper\/statuses\/[a-f0-9]{40}$/);
    assert.equal(options.method, "POST");
    if (change.postError) throw new Error(token);
    const body = JSON.parse(options.body);
    statuses.push({ head: path.split("/").at(-1), ...body });
    return json({ ...body, creator: { ...bot, ...change.creator } }, 201);
  };
  return { calls, statuses, issued, revoked, request };
}

function operationFixture(pulls = [pull], failFirstEvidence = false) {
  const calls = [], logs = [];
  const readPort = (requested, { env: clean }) => {
    assert.equal(requested, repo);
    assert.equal(clean.GH_TOKEN, normalToken);
    assert.equal(clean[PRIVATE_KEY_ENV], undefined);
    assert.equal(clean.ACTIONS_ID_TOKEN_REQUEST_TOKEN, undefined);
    calls.push("reads");
    return { get: async path => {
      if (path.startsWith("/pulls?")) return pulls;
      const match = path.match(/^\/pulls\/(\d+)$/);
      if (match) return pulls.find(p => p.number === Number(match[1]));
      if (failFirstEvidence && path.startsWith(`/pulls/${pr}/files?`)) throw new Error("Fixture evidence unavailable");
      if (path.includes("/files?")) return [{ filename: "README.md", status: "modified" }];
      if (path.startsWith("/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&created="))
        return {total_count:0,workflow_runs:[]}; // a genuinely never-judged docs-only head
      if (path.includes("/statuses?")) return [];
      throw new Error("Unexpected fixture route");
    }};
  };
  const readCheckout = clean => {
    assert.equal(clean[PRIVATE_KEY_ENV], undefined);
    assert.equal(clean.ACTIONS_ID_TOKEN_REQUEST_TOKEN, undefined);
    calls.push("checkout");
    return base;
  };
  return { calls, logs, readPort, readCheckout, log: line => logs.push(line) };
}

test("the runner entry consumes the private key before checkout or reads, signs the pinned app JWT, checks the exact installation scope and revokes after publication", async () => {
  const h = githubFixture(), f = operationFixture(), runtime = { ...env };
  assert.equal(await runScreenOperation(runtime, undefined, { ...f, request: h.request }), 0);
  assert.equal(runtime[PRIVATE_KEY_ENV], undefined);
  assert.deepEqual(f.calls, ["checkout", "reads"]);
  assert.deepEqual(h.issued, h.revoked);
  assert.equal(h.issued.length, 1);
  assert.deepEqual(h.calls, ["/app", `/repos/${repo}/installation`, `/app/installations/${installationId}/access_tokens`,
    "/installation/repositories?per_page=100", `/users/${encodeURIComponent(bot.login)}`, `/repos/${repo}/statuses/${head}`, "/installation/token"]);
  assert.equal(h.statuses[0].state, "success");
  assert.equal(h.statuses[0].context, CONTEXT);
  assert.equal(h.statuses[0].target_url, runUrl("1000"));
});

test("missing and unsuitable private keys and untrusted runtime and checkout identities fail before repository reads or token issuance", async () => {
  const h = githubFixture(), f = operationFixture(), options = { ...f, request: h.request };
  const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" });
  const weak = generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({ type: "pkcs1", format: "pem" });
  for (const change of [{ [PRIVATE_KEY_ENV]: undefined }, { [PRIVATE_KEY_ENV]: "invalid-private-key" }, { [PRIVATE_KEY_ENV]: ec }, { [PRIVATE_KEY_ENV]: weak },
    { GITHUB_REPOSITORY: "Other/repo" }, { GITHUB_REPOSITORY_ID: "1" }, { GITHUB_REPOSITORY_OWNER_ID: "1" }, { GITHUB_REPOSITORY_OWNER: "Other" },
    { GITHUB_ACTIONS: "false" }, { RUNNER_ENVIRONMENT: "self-hosted" }, { RUNNER_OS: "Windows" }, { RUNNER_ARCH: "ARM64" },
    { GITHUB_REF_TYPE: "tag" }, { GITHUB_JOB: "judge" }, { GITHUB_RUN_ID: "0" }, { GITHUB_RUN_ATTEMPT: "0" }, { GH_TOKEN: "" },
    { GITHUB_REF: "refs/pull/7/merge" }, { GITHUB_EVENT_NAME: "pull_request" }, { GITHUB_EVENT_NAME: "issue_comment" },
    { GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/other.yml@refs/heads/dev` }, { GITHUB_SHA: head }, { GITHUB_WORKFLOW_SHA: "wrong" }]) {
    const runtime = { ...env, ...change };
    await assert.rejects(runScreenOperation(runtime, undefined, options), /Invalid|requires|not configured|invalid/);
    assert.equal(runtime[PRIVATE_KEY_ENV], undefined);
  }
  await assert.rejects(runScreenOperation({ ...env }, "unknown", options), /Invalid screen operation/);
  await assert.rejects(runScreenOperation({ ...controlled, GITHUB_REF: "refs/heads/main" }, "controlled-rerun", options), /trusted dev workflow/);
  await assert.rejects(runScreenOperation({ ...env }, undefined, { ...options, readCheckout: () => head }), /checkout SHA does not match/);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(h.calls, []);
});

test("direct pull request events cannot publish from either protected branch, even with an otherwise trusted checkout and key", async () => {
  const h = githubFixture(), f = operationFixture();
  for (const branch of ["main", "dev"]) {
    for (const event of ["pull_request", "pull_request_target"]) {
      const runtime = { ...env, GITHUB_EVENT_NAME: event, GITHUB_BASE_REF: "dev", GITHUB_REF: `refs/heads/${branch}`,
        GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/screen-verdict-shadow.yml@refs/heads/${branch}` };
      await assert.rejects(runScreenOperation(runtime, undefined, { ...f, request: h.request }), /trusted screen workflow/);
      assert.equal(runtime[PRIVATE_KEY_ENV], undefined);
    }
  }
  assert.deepEqual(f.calls, []);
  assert.deepEqual(h.calls, []);
});

test("invalid publication identity, URL and operation-specific journal transition cannot read PRs or request app credentials", async () => {
  let reads = 0, signs = 0, requests = 0;
  const options = { port: { get: () => { reads++; } }, signJwt: () => { signs++; }, request: () => { requests++; } };
  const reconcile = createActionsPublisher({ ...options, operation: "reconcile", runId: "1000" });
  const controller = createActionsPublisher({ ...options, operation: "controlled-rerun", runId: "999" });
  const recorded = journalStatus(repo, intent), released = journalStatus(repo, { ...intent, phase: "released" });
  for (const call of [() => reconcile.post(head,value,runUrl("1000"),0), () => reconcile.post("dev",value,runUrl("1000"),pr),
    () => reconcile.post(head,{...value,state:"neutral"},runUrl("1000"),pr), () => reconcile.post(head,{...value,description:"bad\ntext"},runUrl("1000"),pr),
    () => reconcile.post(head,value,recorded.url,pr), () => reconcile.post(head,value,"https://github.com/Other/repo/actions/runs/1000",pr),
    () => reconcile.postIntent(head,recorded,pr), () => reconcile.postIntent(head,journalStatus(repo,{...intent,phase:"released",controllerRun:1000}),pr),
    () => controller.postIntent(head,released,pr), () => controller.postIntent(head,{...recorded,url:recorded.url.replace("pr=7","pr=8")},pr),
    () => controller.postIntent(head,{...recorded,url:recorded.url.replace("runs/999","runs/1000")},pr), () => controller.post(head,value,recorded.url,pr),
    () => controller.post(head,{state:"pending",description:"Wrong intent"},recorded.url,pr)]) {
    await assert.rejects(call(), /Invalid/);
  }
  assert.deepEqual([reads, signs, requests], [0, 0, 0]);
});

test("ineligible PRs and changed journal basis reject before issuance, and a PR changing after issuance revokes without a write", async () => {
  const { sign } = await import("node:crypto");
  const signJwt = input => sign("RSA-SHA256", Buffer.from(input), keys.privateKey).toString("base64url");
  const h = githubFixture();
  for (const invalid of [{ ...pull, state: "closed" }, { ...pull, draft: true }, { ...pull, number: 8 },
    { ...pull, base: { ...pull.base, ref: "main" } }, { ...pull, head: { ...pull.head, sha: base } },
    { ...pull, head: { ...pull.head, repo: { ...repository, id: 1 } } }, { ...pull, base: { ...pull.base, repo: { ...repository, id: 1 } } }]) {
    const publisher = createActionsPublisher({ operation: "reconcile", runId: "1000", port: { get: () => invalid }, signJwt, request: h.request });
    await assert.rejects(publisher.post(head,value,runUrl("1000"),pr), ScreenPublicationConflict);
  }
  const recorded = journalStatus(repo, intent);
  const controller = createActionsPublisher({ operation: "controlled-rerun", runId: "999", port: { get: () => ({ ...pull, body: "Changed" }) }, signJwt, request: h.request });
  await assert.rejects(controller.postIntent(head,recorded,pr), ScreenPublicationConflict);
  assert.deepEqual(h.calls, []);
  let reads = 0;
  const publisher = createActionsPublisher({ operation: "reconcile", runId: "1000", port: { get: () => ++reads === 1 ? pull : { ...pull, state: "closed" } }, signJwt, request: h.request });
  await assert.rejects(publisher.post(head,value,runUrl("1000"),pr), ScreenPublicationConflict);
  assert.equal(reads, 2);
  assert.equal(h.issued.length, 1);
  assert.deepEqual(h.revoked, h.issued);
  assert.deepEqual(h.statuses, []);
});

test("an ineligible first PR does not stop later PRs, but app authentication or status publication failure stops the scan", async () => {
  const first = { ...pull, head: { ...pull.head, repo: { ...repository, id: 1 } } };
  const second = { ...pull, number: 8, head: { ...pull.head, sha: "c".repeat(40) } };
  for (const failFirstEvidence of [false, true]) {
    const f = operationFixture([first, second], failFirstEvidence), h = githubFixture();
    assert.equal(await runScreenOperation({ ...env }, undefined, { ...f, request: h.request }), 1);
    assert.deepEqual(h.statuses.map(status => status.head), [second.head.sha]);
    assert.ok(f.logs.includes("PR #7 publication rejected for the current PR"));
  }
  for (const change of [{ app: { id: 1 } }, { bot: { id: 1 } }, { creator: { id: 1 } }, { postError: true }, { revokeError: true }]) {
    const h = githubFixture(change), f = operationFixture([pull, second]);
    await assert.rejects(runScreenOperation({ ...env }, undefined, { ...f, request: h.request }), error => {
      assert.match(error.message, /Dedicated screen publisher/);
      assert.doesNotMatch(error.stack, new RegExp(token));
      return true;
    });
    assert.equal(h.calls.filter(path => path === "/app").length, 1);
    assert.deepEqual(h.issued, h.revoked);
    assert.ok(h.statuses.every(status => status.head === head));
  }
});

test("all ordinary GitHub and archive child processes explicitly strip injected publication secrets", () => {
  const calls=[];
  const reader=github(repo,{env,execute:(file,args,options)=>{
    calls.push(file);
    assert.equal(options.env[PRIVATE_KEY_ENV],undefined);
    assert.equal(options.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN,undefined);
    assert.equal(options.env.ACTIONS_ID_TOKEN_REQUEST_URL,undefined);
    assert.equal(options.env.GH_TOKEN,normalToken);
    if(file==="unzip")return '{"receipt":true}';
    if(args[1]==="graphql")return JSON.stringify({data:{node:{lastEditedAt:null,body:"original"}}});
    if(args[1].includes("/artifacts/"))return Buffer.from("mock archive");
    return "{}";
  }});
  assert.deepEqual(reader.get(""),{});
  assert.equal(reader.unedited({node_id:"comment",body:"original"}),true);
  assert.deepEqual(reader.receipt(123),{receipt:true});
  reader.rerunCapture(123);
  assert.deepEqual(calls,["gh","gh","gh","unzip","gh"]);
  assert.equal(env[PRIVATE_KEY_ENV],pem);
});

test("ordinary judge and model paths reject an injected private key before spawning any worker", async () => {
  const { githubPort } = await import("./judge.mjs");
  const { runClaude } = await import("./model.mjs");
  process.env[PRIVATE_KEY_ENV] = pem;
  try {
    assert.throws(() => githubPort(repo), /private key is forbidden/);
    assert.equal(process.env[PRIVATE_KEY_ENV],undefined);
    process.env[PRIVATE_KEY_ENV] = pem;
    await assert.rejects(runClaude({ args: [], input: "" }), /private key is forbidden/);
    assert.equal(process.env[PRIVATE_KEY_ENV],undefined);
  } finally {
    delete process.env[PRIVATE_KEY_ENV];
  }
});

test("rebaseline publisher can only block and reserve its own journal, never issue a green verdict or consume its own reservation",async()=>{
  const transport=githubFixture(), port={get:async path=>{assert.equal(path,"/pulls/"+pr);return pull;}};
  const pub=createActionsPublisher({operation:"rebaseline",runId:"999",port,signJwt:()=>assert.fail("Not authorized to sign"),request:transport.request});
  const r={version:2,pr,head,phase:"reserved",runId:78,attempt:1,controllerRun:999,commentId:122,fingerprint:"c".repeat(64)};
  const consumed={...r,phase:"consumed",freshRun:1002,freshAttempt:1,snapshot:"f".repeat(64)};
  await assert.rejects(pub.post(head,value,runUrl(999),pr),/cannot publish/);
  await assert.rejects(pub.postRebaselineRecord(consumed),/authority/);
  await assert.rejects(pub.postRebaselineRecord({...r,controllerRun:998}),/authority/);
  await assert.rejects(pub.blockRebaseline(r,{state:"success",description:"approved"}),/authority/);
  assert.deepEqual(transport.calls,[]);
});
