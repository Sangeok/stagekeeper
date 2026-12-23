import assert from "node:assert/strict";
import childProcess, { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { SCREEN_APP_IDENTITY, SCREEN_REPOSITORY_ID, SCREEN_REPOSITORY_OWNER_ID } from "./installation-token.mjs";
import { CONTEXT, basisKey, captureName, receiptName } from "./shadow-policy.mjs";
import { PRIVATE_KEY_ENV, RERUN_CONTEXT, SCREEN_REPOSITORY } from "./status-publisher.mjs";

const repo = SCREEN_REPOSITORY, head = "a".repeat(40);
const { appId, installationId, slug, botId } = SCREEN_APP_IDENTITY;
const owner = { id: SCREEN_REPOSITORY_OWNER_ID, login: "Sangeok", type: "User" };
const repository = { id: SCREEN_REPOSITORY_ID, full_name: repo, owner };
const bot = { id: botId, login: `${slug}[bot]`, type: "Bot" };
const permissions = { statuses: "write", metadata: "read" };
const ordinary = "fixture-ordinary-token";
const publicRun = "https://github.com/" + repo + "/actions/runs/888";
const fixture = process.env.SCREEN_VERDICT_CLI_FIXTURE;
const read = () => JSON.parse(readFileSync(fixture, "utf8"));
const write = state => writeFileSync(fixture, JSON.stringify(state));
const response = (value, status = 200) => ({ status, json: async () => structuredClone(value) });

if (fixture) {
  const originalExec = childProcess.execFileSync;
  childProcess.execFileSync = (file, args, options) => {
    assert.equal(Object.hasOwn(process.env, PRIVATE_KEY_ENV), false);
    assert.equal(Object.hasOwn(options.env, PRIVATE_KEY_ENV), false);
    assert.equal(options.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN, undefined);
    assert.equal(options.env.GH_TOKEN, ordinary);
    const state = read(), pull = state.pull;
    state.calls.push(file);
    write(state);
    if (file === "git") return originalExec(file, args, options);
    if (file === "unzip") return JSON.stringify(state.receipt);
    assert.equal(file, "gh");
    assert.equal(args[0], "api");
    assert.equal(args[1].startsWith(`repos/${repo}/`), true);
    const path = args[1].slice(`repos/${repo}`.length).split("?")[0];
    const list = (key, value) => ({ total_count: 1, [key]: [value] });
    if (path === "/pulls") return JSON.stringify([pull]);
    if (path === `/pulls/${pull.number}`) return JSON.stringify(pull);
    if (path === `/pulls/${pull.number}/files`) return JSON.stringify([{ filename: "src/app/page.tsx", status: "modified" }]);
    if (path === "/actions/workflows/screen-capture.yml/runs") return JSON.stringify(list("workflow_runs", state.capture));
    if (path === "/actions/workflows/screen-judge.yml/runs") return JSON.stringify(list("workflow_runs", state.judge));
    if (path === "/actions/runs/100/artifacts") return JSON.stringify(list("artifacts", { id: state.receipt.captureArtifact,
      name: captureName(head,state.capture.run_attempt), expired: false }));
    if (path === `/actions/runs/${state.judge.id}/artifacts`) return JSON.stringify(list("artifacts", { id: 777,
      name: receiptName(pull.number,head,1), expired: false, size_in_bytes: 100 }));
    if (path === "/actions/artifacts/777/zip") return Buffer.from("fixture archive");
    if (path === `/commits/${head}/statuses`) return JSON.stringify(state.statuses);
    if (path === "/actions/runs/100/rerun") {
      assert.equal(args.includes("POST"), true);
      assert.equal(state.live, false);
      assert.equal(state.statuses.find(status => status.context === CONTEXT).state, "pending");
      assert.equal(new URL(state.statuses.find(status => status.context === RERUN_CONTEXT).target_url).searchParams.get("phase"), "reserved");
      state.events.push("dispatch");
      write(state);
      return "";
    }
    throw new Error("Unexpected fixture subprocess path");
  };
  syncBuiltinESMExports();
  globalThis.fetch = async (url, options) => {
    assert.equal(Object.hasOwn(process.env, PRIVATE_KEY_ENV), false);
    assert.equal(new URL(url).origin, "https://api.github.com");
    assert.equal(options.redirect, "error");
    const state = read(), path = url.slice("https://api.github.com".length);
    const auth = options.headers.Authorization;
    if (["/app", `/repos/${repo}/installation`, `/app/installations/${installationId}/access_tokens`].includes(path)) {
      const parts = auth.slice(7).split(".");
      assert.equal(parts.length, 3);
      assert.deepEqual(JSON.parse(Buffer.from(parts[0], "base64url")), { alg: "RS256", typ: "JWT" });
      const claims = JSON.parse(Buffer.from(parts[1], "base64url"));
      assert.equal(claims.iss, String(appId));
      assert.equal(claims.exp - claims.iat, 600);
      assert.equal(verify("RSA-SHA256", Buffer.from(parts.slice(0,2).join(".")), state.publicKey, Buffer.from(parts[2], "base64url")), true);
      if (path === "/app") {
        state.events.push("app"); write(state);
        return response({ id: appId, slug, owner, permissions });
      }
      if (path.endsWith("/installation")) return response({ id: installationId, app_id: appId, app_slug: slug, account: owner,
        target_id: owner.id, target_type: "User", repository_selection: "selected", suspended_at: null, suspended_by: null, permissions });
      assert.deepEqual(JSON.parse(options.body), { repository_ids: [SCREEN_REPOSITORY_ID], permissions });
      assert.equal(state.live, false);
      state.live = true; state.minted++; state.events.push("mint"); write(state);
      return response({ token: `fixture-app-token-${state.minted}`, expires_at: new Date(Date.now()+60000).toISOString(), permissions,
        repository_selection: "selected", repositories: [repository] }, 201);
    }
    const token = `fixture-app-token-${state.minted}`;
    assert.equal(state.live, true);
    assert.equal(auth, `Bearer ${token}`);
    if (path === "/installation/repositories?per_page=100") return response({ total_count: 1, repositories: [repository] });
    if (path === `/users/${encodeURIComponent(bot.login)}`) return response(bot);
    if (path === "/installation/token") {
      assert.equal(options.method, "DELETE");
      state.revoked++; state.live = false; state.events.push("revoke"); write(state);
      if (state.failure === "revoke") throw new Error(token);
      return response(null,204);
    }
    assert.equal(path, `/repos/${repo}/statuses/${head}`);
    assert.equal(options.method, "POST");
    if (state.failure === "post") throw new Error(token);
    const value = JSON.parse(options.body);
    const status = { ...value, creator: bot };
    const phase = value.context === RERUN_CONTEXT ? "journal:" + new URL(value.target_url).searchParams.get("phase") : "verdict:" + value.state;
    state.events.push(phase); state.statuses.unshift(status); write(state);
    return response(state.failure === "author" ? { ...status, creator: { ...bot, id: 1 } } : status,201);
  };
} else {
  const entry = fileURLToPath(new URL("./shadow.mjs", import.meta.url));
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const checkout = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();

  function visualEvidence(state, attempt) {
    const pull = state.pull;
    state.capture = { id: 100, run_attempt: attempt, status: "completed", conclusion: "success", path: ".github/workflows/screen-capture.yml",
      event: "pull_request", head_sha: head, pull_requests: [{number:pull.number,head:{sha:head},base:{ref:"dev"}}],
      repository, head_repository: repository };
    state.judge = { id: 200+attempt, run_attempt: 1, status: "completed", conclusion: "success", path: ".github/workflows/screen-judge.yml",
      event: "workflow_dispatch", head_branch: "dev", head_sha: checkout, display_title: `screen judge #7 ${head}`, updated_at: pull.created_at,
      repository, head_repository: repository };
    state.receipt = { version: 1, pr: pull.number, head, base: checkout, basis: basisKey(pull), captureRun:100, captureAttempt: attempt,
      captureArtifact: 500+attempt, judgeRun: state.judge.id, judgeAttempt:1, judgment:"d".repeat(64), verdict:"match" };
  }

  function host(t, failure) {
    const dir = mkdtempSync(join(tmpdir(),"stagekeeper-publisher-cli-"));
    t.after(() => rmSync(dir,{recursive:true,force:true}));
    const file = join(dir,"remote.json");
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type:"pkcs1", format:"pem" });
    const state = { publicKey: publicKey.export({ type:"spki", format:"pem" }), failure, calls: [], events: [], live: false, minted:0, revoked:0,
      pull: { number:7, created_at:"2026-01-01T00:00:00Z", base:{ref:"dev",sha:checkout,repo:repository},head:{sha:head,repo:repository},
        state:"open",draft:false,changed_files:1,body:"## Summary\n- A changed screen." },
      statuses:[{context:CONTEXT,state:"success",creator:bot,description:"Before rerun",target_url:publicRun}] };
    visualEvidence(state,1);
    const readState = () => JSON.parse(readFileSync(file,"utf8"));
    const writeState = next => writeFileSync(file,JSON.stringify(next));
    writeState(state);
    const baseEnv = { PATH: process.env.PATH, ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {}),
      SCREEN_VERDICT_CLI_FIXTURE:file, [PRIVATE_KEY_ENV]:pem, ACTIONS_ID_TOKEN_REQUEST_TOKEN:"fixture-injected-oidc",
      GH_TOKEN:ordinary,GITHUB_ACTIONS:"true",RUNNER_ENVIRONMENT:"github-hosted",RUNNER_OS:"Linux",RUNNER_ARCH:"X64",
      GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:String(repository.id),GITHUB_REPOSITORY_OWNER:owner.login,GITHUB_REPOSITORY_OWNER_ID:String(owner.id),
      GITHUB_SHA:checkout,GITHUB_WORKFLOW_SHA:checkout,GITHUB_REF_TYPE:"branch",GITHUB_RUN_ATTEMPT:"1",
      PR:"7",HEAD_SHA:head,CAPTURE_RUN:"100",CAPTURE_ATTEMPT:"1" };
    const child = (operation, change = {}) => {
      const controlled = operation === "controlled-rerun";
      const branch = controlled ? "dev" : "main";
      const workflow = controlled ? "screen-judge" : "screen-verdict-shadow";
      const env = { ...baseEnv, GITHUB_JOB:operation, GITHUB_RUN_ID:controlled?"999":"1000",GITHUB_EVENT_NAME:controlled?"workflow_dispatch":"workflow_run",
        GITHUB_REF:`refs/heads/${branch}`,GITHUB_WORKFLOW_REF:`${repo}/.github/workflows/${workflow}.yml@refs/heads/${branch}`, ...change };
      const result = spawnSync(process.execPath, ["--import",import.meta.url,entry,...(controlled ? [operation] : [])], { env, cwd:root, encoding:"utf8", timeout:15000 });
      assert.equal(result.error,undefined);
      assert.equal((result.stdout+result.stderr).includes(pem),false);
      assert.doesNotMatch(result.stdout+result.stderr,/fixture-app-token-|fixture-injected-oidc|BEGIN RSA PRIVATE KEY/);
      return result;
    };
    return { readState, child, nextEvidence() { const next=readState(); visualEvidence(next,2); writeState(next); } };
  }

  test("the real workflow CLI uses in-memory RSA, ordinary child credentials, exactly one rerun and later confirmed release", t => {
    const h = host(t);
    assert.equal(h.child("controlled-rerun").status,0);
    assert.deepEqual(h.readState().events,["app","mint","journal:recorded","revoke","app","mint","verdict:pending","revoke",
      "app","mint","journal:reserved","revoke","dispatch"]);
    h.nextEvidence();
    assert.equal(h.child("reconcile").status,0);
    const state = h.readState();
    assert.deepEqual(state.events.slice(-8),["app","mint","verdict:success","revoke","app","mint","journal:released","revoke"]);
    assert.equal(state.events.filter(event=>event==="dispatch").length,1);
    assert.equal(state.minted,5);
    assert.equal(state.revoked,5);
    assert.equal(state.live,false);
    assert.ok(state.calls.includes("unzip"));
    assert.equal(state.calls.filter(file=>file==="git").length,2);
  });

  test("the real workflow CLI fails closed on checkout mismatch, invalid key, status failure, wrong author and uncertain revocation", t => {
    const invalid = host(t);
    assert.equal(invalid.child("controlled-rerun",{[PRIVATE_KEY_ENV]:"bad-key"}).status,1);
    const wrongKey=generateKeyPairSync("rsa", {modulusLength:2048}).privateKey.export({type:"pkcs1",format:"pem"});
    assert.match(invalid.child("controlled-rerun",{[PRIVATE_KEY_ENV]:wrongKey}).stderr,/token request failed/);
    assert.equal(invalid.child("controlled-rerun",{GITHUB_SHA:head,GITHUB_WORKFLOW_SHA:head}).status,1);
    assert.deepEqual(invalid.readState().events,[]);
    assert.equal(invalid.readState().calls.filter(file=>file==="git").length,2);
    for (const failure of ["post","author","revoke"]) {
      const h=host(t,failure), result=h.child("controlled-rerun");
      assert.equal(result.status,1);
      assert.match(result.stderr,/status request failed|response could not be confirmed|token revocation was not confirmed/);
      const state=h.readState();
      assert.equal(state.events.includes("dispatch"),false);
      assert.equal(state.minted,1);
      assert.equal(state.revoked,1);
      assert.equal(state.live,false);
      assert.equal(state.statuses.length,failure==="post"?1:2);
    }
  });
}
