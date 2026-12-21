import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { RERUN_CONTEXT, controlRerun, readRerunIntent, readScreenStatuses, rerunInputs } from "./rerun-intent.mjs";
import { observe, reconcile } from "./shadow.mjs";
import { CONTEXT, basisKey, captureName, receiptName } from "./shadow-policy.mjs";

const repo = "Example/project", head = "a".repeat(40), base = "b".repeat(40);
const input = { repo, pr: 7, head, base, captureRun: 100, attempt: 1, controllerRun: 999 };
const created = "2026-01-01T00:00:00Z";
const actor = { login: "github-actions[bot]" };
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
    number: 7, created_at: created, base: { ref: "dev", sha: base, repo: { full_name: repo } },
    head: { sha: head, repo: { full_name: repo } }, state: "open", draft: false, changed_files: 1, body: "## Summary\n- A changed screen.",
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
  const status = (sha, value, url, context) => {
    assert.equal(sha, head);
    const state = store.read();
    const phase = context === RERUN_CONTEXT ? new URL(url).searchParams.get("phase") : value.state;
    state.events.push(context === RERUN_CONTEXT ? "journal:" + phase : "verdict:" + phase);
    if (!(state.mode === "unseen" && value.state === "pending" && context === CONTEXT)) {
      state.statuses = [{ context, state: value.state, description: value.description, target_url: url, creator: actor },
        ...state.statuses.filter(s => s.context !== context)];
    }
    if (state.mode === "head-moves" && phase === "reserved") state.pull.head.sha = "c".repeat(40);
    store.write(state);
    if (state.mode === "crash-after-reserve" && phase === "reserved") process.exit(42);
  };
  return {
    get(url) {
      const state = store.read();
      const path = url.split("?")[0];
      if (path === "/pulls") return [state.pull];
      if (path === "/pulls/" + state.pull.number) return state.pull;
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
    post: (sha, value, url) => status(sha,value,url,CONTEXT),
    postIntent: (sha, value) => status(sha,value,value.url,RERUN_CONTEXT),
    receipt: () => store.read().receipt,
    rerunCapture(id) {
      const state = store.read();
      assert.equal(id, 100);
      assert.equal(state.statuses.find(s => s.context === CONTEXT).state, "pending");
      assert.equal(readRerunIntent(state.statuses,repo).phase, "reserved");
      state.events.push("dispatch:" + id);
      store.write(state);
      if (state.mode === "crash-after-dispatch") process.exit(43);
      if (state.mode === "remote-error") throw new Error("Lost remote response");
    },
  };
}
const localPath = fileURLToPath(import.meta.url);
if (process.argv[2] === "fixture-worker") {
  const store = remote(process.argv[3]), fake = port(store), operation = process.argv[4];
  try {
    if (operation === "reconcile") process.exitCode = await reconcile(fake,repo,workflow,()=>{});
    else await controlRerun(fake,JSON.parse(operation),observe);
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
  const phase = f => readRerunIntent(f.read().statuses,repo)?.phase;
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
  test("verified release allows a separately requested next cycle, never a replay of the prior attempt", t => {
    const f=fixture(t);
    assert.equal(f.child(input).status,0);
    f.mutate(s=>visualEvidence(s,2));
    assert.equal(f.child("reconcile").status,0);
    assert.equal(phase(f),"released");
    assert.match(f.child(input).stderr,/not the current passing evidence/);
    assert.equal(f.child({ ...input, attempt: 2, controllerRun: 1010 }).status,0);
    assert.equal(readRerunIntent(f.read().statuses,repo).minimumAttempt,3);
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
  test("controller and reconciler share the same non-cancelling Actions writer group without granting rerun credentials to the regular judge", () => {
    const shadow=readFileSync(new URL("../../workflows/screen-verdict-shadow.yml",import.meta.url),"utf8");
    const judge=readFileSync(new URL("../../workflows/screen-judge.yml",import.meta.url),"utf8");
    const rerun=judge.split("\n  controlled-rerun:")[1];
    assert.match(shadow,/group: screen-verdict-shadow\r?\n\s+cancel-in-progress: false/);
    assert.match(rerun,/group: screen-verdict-shadow\r?\n\s+cancel-in-progress: false/);
    assert.match(rerun,/actions: write/);
    assert.doesNotMatch(judge.split("\n  controlled-rerun:")[0],/actions: write/);
    assert.doesNotMatch(rerun,/secrets\./);
    assert.match(rerun,/ref: \$\{\{ github.sha \}\}/);
  });
}
