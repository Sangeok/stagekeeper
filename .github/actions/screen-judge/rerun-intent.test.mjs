import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { RERUN_CONTEXT, controlRerun, readRerunIntent, readScreenStatuses, rerunInputs } from "./rerun-intent.mjs";
import { github, observe, reconcile, runScreenOperation } from "./shadow.mjs";
import { CONTEXT, basisKey, captureName, receiptName } from "./shadow-policy.mjs";
import { PRIVATE_KEY_ENV, SCREEN_REPOSITORY } from "./status-publisher.mjs";
import { SCREEN_APP_IDENTITY, SCREEN_REPOSITORY_ID, SCREEN_REPOSITORY_OWNER_ID } from "./installation-token.mjs";

const repo = SCREEN_REPOSITORY, head = "a".repeat(40), base = "b".repeat(40);
const input = { repo, pr: 7, head, base, captureRun: 100, attempt: 1, controllerRun: 999 };
const created = "2026-01-01T00:00:00Z";
const botId = SCREEN_APP_IDENTITY.botId;
const actor = { login: `${SCREEN_APP_IDENTITY.slug}[bot]`, id: botId, type: "Bot" };
const workflow = "https://github.com/" + repo + "/actions/runs/999";

function visualEvidence(state, attempt, options = {}) {
  const pull = state.pull;
  const run = options.run ?? 100;
  const repoRef = { full_name: repo };
  state.capture = { id: run, run_attempt: attempt, status: "completed", conclusion: "success",
    path: ".github/workflows/screen-capture.yml", event: "pull_request", head_sha: pull.head.sha,
    pull_requests: [{ number: pull.number, head: { sha: pull.head.sha }, base: { ref: "dev" } }],
    repository: repoRef, head_repository: repoRef };
  state.judge = { id: 200 + attempt, run_attempt: 1, status: "completed", conclusion: "success", head_sha: pull.base.sha, head_branch: "dev",
    path: ".github/workflows/screen-judge.yml", event: "workflow_dispatch", display_title: "screen judge #" + pull.number + " " + pull.head.sha,
    updated_at: created, repository: repoRef, head_repository: repoRef };
  state.receipt = { version: 1, pr: pull.number, head: pull.head.sha, base: pull.base.sha, basis: basisKey(pull),
    captureRun: run, captureAttempt: options.receiptAttempt ?? attempt, captureArtifact: 500 + attempt,
    judgeRun: 200 + attempt, judgeAttempt: 1, judgment: "d".repeat(64), verdict: "match" };
}

function initial() {
  const state = { mode: "normal", events: [], pull: {
    number: 7, created_at: created, base: { ref: "dev", sha: base, repo: { full_name: repo, id: SCREEN_REPOSITORY_ID } },
    head: { sha: head, repo: { full_name: repo, id: SCREEN_REPOSITORY_ID } }, state: "open", draft: false, changed_files: 1, body: "## Summary\n- A changed screen.",
  }, statuses: [{ context: CONTEXT, state: "success", creator: actor, description: "Before rerun", target_url: workflow }] };
  visualEvidence(state, 1);
  return state;
}

function remote(file) {
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  const write = state => {
    const next = file + ".new";
    writeFileSync(next, JSON.stringify(state), { flush: true });
    renameSync(next, file);
  };
  return { read, write };
}

function port(store) {
  const status = (sha, value, url, context, pr) => {
    assert.equal(sha, head);
    const state = store.read();
    assert.equal(pr,state.pull.number);
    const phase = context === RERUN_CONTEXT ? new URL(url).searchParams.get("phase") : value.state;
    state.events.push(context === RERUN_CONTEXT ? "journal:" + phase : "verdict:" + phase);
    if (!(state.mode === "unseen" && value.state === "pending" && context === CONTEXT)) {
      state.statuses = [{ context, state: value.state, description: value.description, target_url: url, creator: actor },
        ...state.statuses];
    }
    if (state.mode === "verdict-changes-before-release" && context === CONTEXT && phase === "success") {
      state.statuses.unshift({...state.statuses[0],context:"Stagekeeper/Screen-Verdict",creator:{...actor,id:999}});
      state.mode = "normal";
    }
    if (state.mode === "head-moves" && phase === "reserved") state.pull.head.sha = "c".repeat(40);
    store.write(state);
    if (state.mode === "crash-after-reserve" && phase === "reserved") process.exit(42);
  };
  const reader = {
    get(url) {
      const state = store.read();
      const path = url.split("?")[0];
      if (path === "/pulls") return [state.pull];
      if (path === "/pulls/" + state.pull.number) {
        if (state.events.includes("journal:reserved") && state.mode === "journal-changes-before-dispatch") {
          state.statuses.unshift({...state.statuses.find(s=>s.context===RERUN_CONTEXT),context:"Stagekeeper/Screen-Rerun-Intent",creator:{...actor,id:999}});
          state.mode = "normal";
          store.write(state);
        }
        return state.pull;
      }
      if (path === "/pulls/" + state.pull.number + "/files") return [{ filename: "src/app/page.tsx", status: "modified" }];
      if (path === "/actions/workflows/screen-capture.yml/runs") return { total_count: 1, workflow_runs: [state.capture] };
      if (path === "/actions/workflows/screen-judge.yml/runs") return { total_count: 1, workflow_runs: [state.judge] };
      if (path === "/actions/runs/" + state.capture.id + "/artifacts")
        return { total_count: 1, artifacts: [{ id: 500 + state.capture.run_attempt, name: captureName(state.pull.head.sha,state.capture.run_attempt), expired: false }] };
      if (path === "/actions/runs/" + state.judge.id + "/artifacts")
        return { total_count: 1, artifacts: [{ id: 555, name: receiptName(state.pull.number,state.pull.head.sha,1), expired: false, size_in_bytes: 100 }] };
      if (path === "/commits/" + head + "/statuses") return state.statuses;
      throw new Error("Unexpected fixture lookup " + path);
    },
    receipt: () => store.read().receipt,
    rerunCapture(id) {
      const state = store.read();
      assert.equal(id, 100);
      assert.equal(state.statuses.find(s => s.context === CONTEXT).state, "pending");
      assert.equal(readRerunIntent([state.statuses.find(s=>s.context===RERUN_CONTEXT)],repo,botId).phase, "reserved");
      state.events.push("dispatch:" + id);
      store.write(state);
      if (state.mode === "crash-after-dispatch") process.exit(43);
      if (state.mode === "remote-error") throw new Error("Lost remote response");
    },
  };
  const publisher = { botId, post: (sha, value, url, pr) => status(sha,value,url,CONTEXT,pr),
    postIntent: (sha, value, pr) => status(sha,value,value.url,RERUN_CONTEXT,pr) };
  return { reader, publisher };
}
const localPath = fileURLToPath(import.meta.url);
if (process.argv[2] === "fixture-worker") {
  const store = remote(process.argv[3]), {reader,publisher} = port(store), operation = process.argv[4];
  try {
    if (operation === "reconcile") process.exitCode = await reconcile(reader,publisher,repo,workflow,()=>{});
    else await controlRerun(reader,publisher,JSON.parse(operation),observe);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
} else {
  function fixture(t, mode = "normal") {
    const dir = mkdtempSync(join(tmpdir(), "stagekeeper-controlled-rerun-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir,"remote.json"), store = remote(file), seed = initial();
    seed.mode = mode;
    store.write(seed);
    const child = operation => spawnSync(process.execPath, [localPath,"fixture-worker",file,
      operation === "reconcile" ? operation : JSON.stringify(operation)], { encoding: "utf8", timeout: 12000 });
    return { ...store, child, mutate(change) { const s = store.read(); change(s); store.write(s); } };
  }
  const verdict = f => f.read().statuses.find(s=>s.context===CONTEXT).state;
  const intent = f => readRerunIntent(f.read().statuses.filter(s=>s.context===RERUN_CONTEXT).slice(0,1),repo,botId);
  const phase = f => intent(f)?.phase;
  test("a new process persists the intent and confirms pending before the exact capture dispatch", t => {
    const f = fixture(t), result = f.child(input);
    assert.equal(result.status,0,result.stderr);
    assert.deepEqual(f.read().events,["journal:recorded","verdict:pending","journal:reserved","dispatch:100"]);
    assert.equal(verdict(f),"pending");
    assert.equal(f.child("reconcile").status,0);
    assert.equal(verdict(f),"pending");
  });
  test("a pre-reservation missing pending confirmation can resume the same controller but never dispatches blindly", t => {
    const f = fixture(t,"unseen");
    assert.match(f.child(input).stderr,/Blocking status not yet visible/);
    assert.equal(phase(f),"recorded");
    assert.equal(verdict(f),"success");
    assert.equal(f.read().events.includes("dispatch:100"),false);
    f.mutate(s=>{ s.mode="normal"; });
    assert.match(f.child({ ...input, controllerRun: 998 }).stderr,/already reserved or/);
    assert.equal(f.child(input).status,0);
    assert.equal(f.read().events.filter(e=>e==="dispatch:100").length,1);
  });
  test("process exit after reservation and before the API call cannot dispatch or release from earlier evidence", t => {
    const f = fixture(t,"crash-after-reserve");
    assert.equal(f.child(input).status,42);
    assert.equal(phase(f),"reserved");
    assert.match(f.child(input).stderr,/already reserved or/);
    assert.equal(f.child("reconcile").status,0);
    assert.equal(verdict(f),"pending");
    assert.equal(f.read().events.includes("dispatch:100"),false);
  });
  test("a killed caller after a possible API effect never sends a duplicate and accepts only fresh evidence", t => {
    const f = fixture(t,"crash-after-dispatch");
    assert.equal(f.child(input).status,43);
    assert.match(f.child(input).stderr,/already reserved or/);
    assert.equal(f.child("reconcile").status,0);
    assert.equal(verdict(f),"pending");
    f.mutate(s=>visualEvidence(s,2,{ receiptAttempt:1 }));
    assert.equal(f.child("reconcile").status,0);
    assert.equal(verdict(f),"pending");
    f.mutate(s=>visualEvidence(s,2));
    assert.equal(f.child("reconcile").status,0);
    assert.equal(verdict(f),"success");
    assert.equal(phase(f),"released");
    assert.equal(f.read().events.filter(e=>e==="dispatch:100").length,1);
  });
  test("an ambiguous API return leaves the reservation active after process exit", t => {
    const f=fixture(t,"remote-error");
    assert.match(f.child(input).stderr,/dispatch was not confirmed/);
    assert.equal(phase(f),"reserved");
    assert.equal(verdict(f),"pending");
    assert.match(f.child({ ...input, controllerRun: 1001 }).stderr,/already reserved or/);
    assert.equal(f.read().events.filter(e=>e==="dispatch:100").length,1);
  });
  test("a different current capture cannot satisfy the saved rerun intent, even with a valid same-head receipt", t => {
    const f=fixture(t);
    assert.equal(f.child(input).status,0);
    f.mutate(s=>visualEvidence(s,2,{ run:101 }));
    assert.equal(f.child("reconcile").status,0);
    assert.equal(verdict(f),"pending");
    assert.equal(phase(f),"reserved");
  });
  test("the same head on a different PR or basis cannot inherit or release a reservation", t => {
    const f=fixture(t);
    assert.equal(f.child(input).status,0);
    f.mutate(s=>{
      s.pull.number=8;
      s.pull.body="Different PR basis.";
      visualEvidence(s,2);
    });
    assert.equal(f.child("reconcile").status,0);
    assert.equal(verdict(f),"pending");
    assert.equal(phase(f),"reserved");
  });
  test("the controller refuses to dispatch if the head changes after the blocking status", t => {
    const f=fixture(t,"head-moves");
    assert.match(f.child(input).stderr,/Pull request or base changed/);
    assert.equal(f.read().events.includes("dispatch:100"),false);
    assert.equal(verdict(f),"pending");
  });
  test("final verification rejects a newer unrelated journal after reservation and prevents dispatch", t => {
    const f=fixture(t,"journal-changes-before-dispatch");
    assert.match(f.child(input).stderr,/Untrusted screen rerun journal/);
    assert.deepEqual(f.read().events,["journal:recorded","verdict:pending","journal:reserved"]);
    f.mutate(s=>visualEvidence(s,2));
    assert.equal(f.child("reconcile").status,1);
    assert.equal(verdict(f),"error");
    assert.equal(f.read().events.includes("journal:released"),false);
  });
  test("fresh capture evidence cannot release a reservation after another publisher supersedes the latest passing verdict", t => {
    const f=fixture(t);
    assert.equal(f.child(input).status,0);
    f.mutate(s=>{visualEvidence(s,2);s.mode="verdict-changes-before-release";});
    assert.equal(f.child("reconcile").status,1);
    assert.equal(verdict(f),"error");
    assert.equal(phase(f),"reserved");
    assert.equal(f.read().events.includes("journal:released"),false);
    assert.equal(f.read().events.filter(e=>e==="dispatch:100").length,1);
  });
  test("verified release allows a separately requested next cycle, never a replay of the prior attempt", t => {
    const f=fixture(t);
    assert.equal(f.child(input).status,0);
    f.mutate(s=>visualEvidence(s,2));
    assert.equal(f.child("reconcile").status,0);
    assert.equal(phase(f),"released");
    assert.match(f.child(input).stderr,/not the current passing evidence/);
    assert.equal(f.child({ ...input, attempt: 2, controllerRun: 1010 }).status,0);
    assert.equal(intent(f).minimumAttempt,3);
    assert.equal(verdict(f),"pending");
  });
  test("an unknown journal source cannot authorize sending or a new success", t => {
    const f=fixture(t);
    assert.equal(f.child(input).status,0);
    f.mutate(s=>{ s.statuses.find(x=>x.context===RERUN_CONTEXT).creator={login:"someone"}; });
    assert.match(f.child(input).stderr,/Untrusted screen rerun journal/);
    assert.equal(f.child("reconcile").status,1);
    assert.equal(verdict(f),"error");
  });
  test("a newer foreign app, shared bot or wrong user type cannot authorize reruns using earlier successes", t => {
    for (const creator of [{...actor,id:999},{...actor,type:"User"},{login:"github-actions[bot]",type:"Bot",id:41898282},{login:actor.login}]) {
      const f=fixture(t);
      f.mutate(s=>s.statuses.unshift({...s.statuses[0],context:"Stagekeeper/Screen-Verdict",creator}));
      assert.match(f.child(input).stderr,/Untrusted screen verdict status/);
      assert.deepEqual(f.read().events,[]);
    }
  });
  test("status history does not treat a missing or truncated page as evidence that no intent exists", async () => {
    const old={context:CONTEXT,state:"success"};
    const latest={context:CONTEXT,state:"pending"};
    const journal={context:RERUN_CONTEXT,state:"pending"};
    const other=Array.from({length:99},(_,i)=>({context:"unrelated/"+i,state:"success"}));
    const pages=[];
    const selected=await readScreenStatuses({get:async url=>{
      pages.push(url);
      return pages.length===1 ? [latest,...other] : [old,journal];
    }},head);
    assert.deepEqual(selected,[latest,journal]);
    assert.equal(pages.length,2);
    await assert.rejects(readScreenStatuses({get:async()=>[latest,...other]},head),/truncated screen status history/);
  });
  test("workflow invocation rejects untrusted refs and malformed or incomplete intent identity", () => {
    const env={ GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+"/.github/workflows/screen-judge.yml@refs/heads/dev",
      GITHUB_REF:"refs/heads/dev",GITHUB_EVENT_NAME:"workflow_dispatch",PR:"7",HEAD_SHA:head,GITHUB_SHA:base,
      CAPTURE_RUN:"100",CAPTURE_ATTEMPT:"1",GITHUB_RUN_ID:"999" };
    assert.deepEqual(rerunInputs(env),input);
    assert.throws(()=>rerunInputs({ ...env,GITHUB_REF:"refs/heads/main" }),/trusted dev workflow/);
    assert.throws(()=>rerunInputs({ ...env,GITHUB_WORKFLOW_REF:repo+"/.github/workflows/other.yml@refs/heads/dev" }),/trusted dev workflow/);
    assert.throws(()=>rerunInputs({ ...env,CAPTURE_ATTEMPT:"" }),/Invalid controlled rerun input/);
  });
  test("both operations use only the dedicated status transport and a failed token stops dispatch until the same controller resumes", async t => {
    const f=fixture(t), {reader,publisher}=port(f);
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs1", format: "pem" });
    const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+"/.github/workflows/screen-judge.yml@refs/heads/dev",
      GITHUB_REPOSITORY_ID:String(SCREEN_REPOSITORY_ID),GITHUB_REPOSITORY_OWNER_ID:String(SCREEN_REPOSITORY_OWNER_ID),
      GITHUB_REPOSITORY_OWNER:"Sangeok",GITHUB_ACTIONS:"true",RUNNER_ENVIRONMENT:"github-hosted",RUNNER_OS:"Linux",RUNNER_ARCH:"X64",
      GITHUB_JOB:"controlled-rerun",GITHUB_REF_TYPE:"branch",GITHUB_REF:"refs/heads/dev",GITHUB_EVENT_NAME:"workflow_dispatch",
      PR:"7",HEAD_SHA:head,GITHUB_SHA:base,GITHUB_WORKFLOW_SHA:base,GITHUB_RUN_ATTEMPT:"1",
      CAPTURE_RUN:"100",CAPTURE_ATTEMPT:"1",GITHUB_RUN_ID:"999",[PRIVATE_KEY_ENV]:pem,GH_TOKEN:"ordinary-job-token"};
    const shadowEnv={...env,GITHUB_JOB:"reconcile",GITHUB_RUN_ID:"1000",GITHUB_EVENT_NAME:"workflow_run",GITHUB_REF:"refs/heads/main",
      GITHUB_WORKFLOW_REF:repo+"/.github/workflows/screen-verdict-shadow.yml@refs/heads/main"};
    const requests=[], issued=[], revoked=[];
    const owner={id:SCREEN_REPOSITORY_OWNER_ID,login:"Sangeok",type:"User"};
    const repository={id:SCREEN_REPOSITORY_ID,full_name:repo,owner};
    const permissions={statuses:"write",metadata:"read"};
    const {appId,installationId,slug}=SCREEN_APP_IDENTITY;
    const json=(value,status=200)=>({status,json:async()=>value});
    let denyPending=true, liveToken=null;
    const options={readPort:(requested,{env:clean})=>{assert.equal(requested,repo);assert.equal(clean[PRIVATE_KEY_ENV],undefined);return reader;},
      readCheckout:clean=>{assert.equal(clean[PRIVATE_KEY_ENV],undefined);return base;},log:()=>{},
      request:async(url,options)=>{
        const path=url.slice("https://api.github.com".length);
        if (["/app",`/repos/${repo}/installation`,`/app/installations/${installationId}/access_tokens`].includes(path)) {
          const [header,payload,signature]=options.headers.Authorization.slice(7).split(".");
          assert.equal(JSON.parse(Buffer.from(payload,"base64url")).iss,String(appId));
          assert.equal(verify("RSA-SHA256",Buffer.from(`${header}.${payload}`),publicKey,Buffer.from(signature,"base64url")),true);
          if(path==="/app")return json({id:appId,slug,owner,permissions});
          if(path===`/repos/${repo}/installation`)return json({id:installationId,app_id:appId,app_slug:slug,account:owner,
            target_id:owner.id,target_type:"User",repository_selection:"selected",suspended_at:null,suspended_by:null,permissions});
          assert.deepEqual(JSON.parse(options.body),{repository_ids:[SCREEN_REPOSITORY_ID],permissions});
          assert.equal(liveToken,null);
          if(denyPending&&issued.length===1)throw new Error("private token service details");
          liveToken="dedicated-mock-token-"+(issued.length+1);
          issued.push(liveToken);
          return json({token:liveToken,expires_at:new Date(Date.now()+60000).toISOString(),permissions,
            repository_selection:"selected",repositories:[repository]},201);
        }
        assert.ok(liveToken);
        assert.equal(options.headers.Authorization,"Bearer "+liveToken);
        if(path==="/installation/repositories?per_page=100")return json({total_count:1,repositories:[repository]});
        if(path===`/users/${encodeURIComponent(actor.login)}`)return json(actor);
        if(path==="/installation/token"){
          assert.equal(options.method,"DELETE");
          revoked.push(liveToken);
          liveToken=null;
          return {status:204};
        }
        const value=JSON.parse(options.body);
        assert.equal(url,`https://api.github.com/repos/${repo}/statuses/${head}`);
        requests.push(value.context);
        if(value.context===CONTEXT) publisher.post(head,value,value.target_url,input.pr);
        else publisher.postIntent(head,{...value,url:value.target_url},input.pr);
        return {status:201,json:async()=>({...value,creator:actor})};
      }};
    await assert.rejects(runScreenOperation({...env},"controlled-rerun",options),/Dedicated screen publisher token request failed/);
    assert.deepEqual(f.read().events,["journal:recorded"]);
    assert.equal(phase(f),"recorded");
    assert.deepEqual(revoked,issued);
    denyPending=false;
    assert.equal(await runScreenOperation({...env},"controlled-rerun",options),0);
    assert.deepEqual(f.read().events,["journal:recorded","verdict:pending","journal:reserved","dispatch:100"]);
    assert.equal(await runScreenOperation({...shadowEnv},undefined,options),0);
    assert.equal(verdict(f),"pending");
    f.mutate(s=>visualEvidence(s,2));
    assert.equal(await runScreenOperation({...shadowEnv},undefined,options),0);
    assert.equal(verdict(f),"success");
    assert.equal(phase(f),"released");
    assert.deepEqual(requests,[RERUN_CONTEXT,CONTEXT,RERUN_CONTEXT,CONTEXT,CONTEXT,RERUN_CONTEXT]);
    assert.equal(issued.length,requests.length);
    assert.deepEqual(revoked,issued);
    assert.equal(liveToken,null);
    assert.equal(github(repo).post,undefined);
    assert.equal(github(repo).postIntent,undefined);
  });
  test("controller and reconciler share the same non-cancelling Actions writer group without granting rerun credentials to the regular judge", () => {
    const shadow=readFileSync(new URL("../../workflows/screen-verdict-shadow.yml",import.meta.url),"utf8");
    const judge=readFileSync(new URL("../../workflows/screen-judge.yml",import.meta.url),"utf8");
    const rerun=judge.split("\n  controlled-rerun:")[1].split("\n  rebaseline:")[0];
    const rebaseline=judge.split("\n  rebaseline:")[1].split("\n  notify-shadow:")[0];
    const reconcile=shadow.split("\n  reconcile:")[1];
    const beforeReconcile=shadow.split("\n  reconcile:")[0];
    assert.match(beforeReconcile,/\npermissions: \{\}\r?\n/);
    assert.doesNotMatch(beforeReconcile,/SCREEN_VERDICT_APP_PRIVATE_KEY|secrets\./);
    assert.doesNotMatch(shadow,/statuses: write|id-token: write|SCREEN_VERDICT_APP_BOT_ID|SCREEN_VERDICT_PUBLISH_URL|tailscale|SK_TS_|npm ci|npm install|claude|continue-on-error:\s*true/);
    assert.match(shadow,/group: screen-verdict-shadow\r?\n\s+cancel-in-progress: false/);
    assert.match(rerun,/group: screen-verdict-shadow\r?\n\s+cancel-in-progress: false/);
    assert.match(rerun,/actions: write/);
    assert.doesNotMatch(judge.split("\n  controlled-rerun:")[0],/actions: write/);
    const ordinary=judge.split("\n  controlled-rerun:")[0];
    assert.doesNotMatch(ordinary,/SCREEN_VERDICT_APP_PRIVATE_KEY|screen-verdict-publisher|id-token: write/);
    for (const writer of [reconcile,rerun,rebaseline]) {
      assert.match(writer,/statuses: read/);
      assert.doesNotMatch(writer,/statuses: write|id-token: write|SCREEN_VERDICT_APP_BOT_ID|SCREEN_VERDICT_PUBLISH_URL|tailscale|SK_TS_|npm ci|npm install|claude|continue-on-error:\s*true/);
      assert.match(writer,/environment:\r?\n\s+name: screen-verdict-publisher\r?\n\s+deployment: false/);
      assert.match(writer,/GH_TOKEN: \$\{\{ github.token \}\}/);
      assert.match(writer,/actions\/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09/);
      assert.match(writer,/actions\/setup-node@a0853c24544627f65ddf259abe73b1d18a591444/);
      assert.match(writer,/ref: \$\{\{ github.workflow_sha \}\}/);
      assert.match(writer,/persist-credentials: false/);
      assert.match(writer,/github.repository == 'Sangeok\/stagekeeper'/);
      assert.match(writer,/github.repository_id == '1350406315'/);
      assert.match(writer,/github.repository_owner_id == '103489700'/);
      const finalStep=writer.slice(writer.lastIndexOf("      - name:"));
      assert.doesNotMatch(writer.slice(0,writer.lastIndexOf("      - name:")),/SCREEN_VERDICT_APP_PRIVATE_KEY|secrets\./);
      assert.deepEqual(finalStep.match(/secrets\.[A-Z_]+/g),["secrets.SCREEN_VERDICT_APP_PRIVATE_KEY"]);
      assert.match(finalStep,/SCREEN_VERDICT_APP_PRIVATE_KEY: \$\{\{ secrets.SCREEN_VERDICT_APP_PRIVATE_KEY \}\}/);
      assert.match(finalStep,/run: node \.github\/actions\/screen-judge\/shadow\.mjs/);
    }
    assert.match(shadow,/github.workflow_ref == 'Sangeok\/stagekeeper\/\.github\/workflows\/screen-verdict-shadow.yml@refs\/heads\/main'/);
    assert.match(shadow,/github.workflow_ref == 'Sangeok\/stagekeeper\/\.github\/workflows\/screen-verdict-shadow.yml@refs\/heads\/dev'/);
    assert.doesNotMatch(shadow,/\bpull_request(?:_target)?:|github\.event_name == 'pull_request(?:_target)?'/);
    assert.match(rerun,/github.workflow_ref == 'Sangeok\/stagekeeper\/\.github\/workflows\/screen-judge.yml@refs\/heads\/dev'/);
    assert.match(rerun,/github.event_name == 'workflow_dispatch' && inputs.operation == 'controlled-rerun'/);
  });
  test("all seven PR event types wake reconciliation through the capture or permissionless notification workflow", () => {
    const shadow=readFileSync(new URL("../../workflows/screen-verdict-shadow.yml",import.meta.url),"utf8").replace(/\r\n/g,"\n");
    const capture=readFileSync(new URL("../../workflows/screen-capture.yml",import.meta.url),"utf8");
    const request=readFileSync(new URL("../../workflows/screen-verdict-request.yml",import.meta.url),"utf8").replace(/\r\n/g,"\n");
    const captureTypes=capture.match(/\n  pull_request:\r?\n    types: \[([^\]]+)\]/)?.[1].split(", ");
    assert.deepEqual(captureTypes,["opened","synchronize","reopened","ready_for_review"]);
    assert.equal(request,`name: screen-verdict-request
on:
  pull_request:
    branches: [dev]
    types: [edited, closed, converted_to_draft]

permissions: {}

jobs:
  notify:
    runs-on: ubuntu-latest
    timeout-minutes: 1
    steps:
      - run: echo 'Screen verdict reconciliation requested'
`);
    assert.match(shadow,/\n  workflow_run:\n    workflows: \[screen-capture, screen-judge, screen-verdict-request\]\n    types: \[requested, in_progress, completed\]/);
    assert.doesNotMatch(shadow,/\bpull_request(?:_target)?:|github\.event\.workflow_run/);
  });

}
