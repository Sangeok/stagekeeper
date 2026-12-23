import assert from "node:assert/strict";
import test from "node:test";
import { basisKey, digest } from "./shadow-policy.mjs";
import { reserveRebaseline, consumeRebaseline } from "./rebaseline-controller.mjs";
import { REBASELINE_CONTEXT, readRebaselineJournal, rebaselineStatus } from "./rebaseline-journal.mjs";
import { rebaselinePort } from "./rebaseline-port.mjs";
import { validateScreenWorkflow } from "./actions-publisher.mjs";
import { readFileSync } from "node:fs";

const repo={id:1350406315,full_name:"Sangeok/stagekeeper",owner:{id:103489700}};
const actor=103489700, botId=371746115, head="b".repeat(40), base="a".repeat(40);
const iso=n=>new Date(1750000000000+n).toISOString();
const pull={number:9,state:"open",draft:false,created_at:iso(0),body:"approved exact checks",
  base:{repo,ref:"dev",sha:base},head:{repo,sha:head}};
const proof=(run,attempt)=>({runId:run,attempt:1,base,head,heldBasis:digest("old"),currentBasis:digest("corrected"),
  basisKey:basisKey(pull),captureRun:202,captureAttempt:attempt,captureArtifact:350+run,judgeDigest:digest(["normal",run]),
  receiptArtifact:run+100,judgmentArtifact:run+200,captureArchiveDigest:"sha256:"+digest(["capture",run]),
  receiptArchiveDigest:"sha256:"+digest(["receipt",run]),judgmentArchiveDigest:"sha256:"+digest(["judgment",run])});
const old={...proof(199,1),currentBasis:digest("old")}, corrected=proof(201,2), fresh=proof(205,3);
const chain=(c,lineage)=>({repository:{id:repo.id,name:repo.full_name},pr:9,current:{...c,
  coverage:"all-scoped-assertions-observed",bodyDigest:digest(pull.body)},original:old,
  fingerprint:digest(["verified",c,lineage]),lineage});
const before=chain(corrected,[corrected,old]), after=chain(fresh,[fresh,corrected,old]);
const request={pr:9,head,runId:201,attempt:1,commentId:500,controllerRun:203,fingerprint:before.fingerprint};
function fixture() {
  const s={pull:structuredClone(pull),now:1750000004000,collisions:1,dispatches:0,pending:false,attempt:2,
    comment:{id:500,user:{id:actor,type:"User"},issue_url:"https://api.github.com/repos/Sangeok/stagekeeper/issues/9",
      unedited:true,created_at:iso(1800),updated_at:iso(1800),body:"/stagekeeper intent-changed v2:"+before.fingerprint+" Correct missing scoped expectations"},
    before:structuredClone(before),after:structuredClone(after),statuses:[]};
  const get=async str=> {assert.match(str,/^\/commits\/[a-f0-9]{40}\/statuses\?per_page=100&page=1$/);return structuredClone(s.statuses);};
  const append=r=>{
    const v=rebaselineStatus(r);s.statuses.unshift({id:1000+s.statuses.length,context:REBASELINE_CONTEXT,created_at:iso(2000+s.statuses.length),
      state:v.state,description:v.description,target_url:v.url,creator:{id:botId,type:"Bot",login:"dedicated[bot]"}});
  };
  const p={now:()=>s.now,pull:async()=>s.pull,requireTrustedRollout:async()=>{},collisions:async()=>s.collisions,
    inspect:async(_pull,run)=>run===201?s.before:s.after,
    latestCapture:async()=>({repository:repo,head_repository:repo,id:202,run_attempt:s.attempt,path:".github/workflows/screen-capture.yml",
      event:"pull_request",head_sha:head,pull_requests:[{number:9,head:{sha:head},base:{ref:"dev"}}],status:"completed",conclusion:"success"}),
    timeline:async()=>({reserved:Date.parse(iso(2000)),dispatched:Date.parse(iso(2010)),captureStart:Date.parse(iso(2200)),captured:Date.parse(iso(2600)),judgeCreated:Date.parse(iso(2650)),judgeStart:Date.parse(iso(2680)),...s.times}),
    ownerComment:async()=>s.comment,judgeFinished:async run=>run===201?iso(1200):iso(3000),
    journal:async h=>readRebaselineJournal({get},h,botId),reserve:async r=>append(r),confirmDispatch:async r=>append(r),consume:async r=>append(r),
    block:async()=>{s.pending=true;},blocked:async()=>s.pending,rerunCapture:async()=>{s.dispatches++;s.attempt++;}};
  return {s,p,get};
}

const latest=async()=>({runId:205,attempt:1});

test("independent fresh complete evidence consumes a reservation once, leaving a re-verifiable read trail",async()=>{
  const {s,p}=fixture();
  const r=await reserveRebaseline(p,request);
  assert.equal(s.dispatches,1);
  assert.equal(r.phase,"dispatched");assert.equal(s.statuses.length,2);
  await assert.rejects(consumeRebaseline(p,r,async()=>({runId:201,attempt:1})),/Awaiting a new independent judge/);
  const v=await consumeRebaseline(p,r,latest);
  assert.equal(v.state,"success");assert.match(v.description,/^Fresh independently matched screen evidence \[v2:[a-f\d]{64}\]$/);
  const saved=await p.journal(head);
  assert.equal(saved.phase,"consumed");assert.equal(saved.freshRun,205);assert.equal(saved.snapshot,v.receipt);
  const again=await consumeRebaseline(p,saved,latest);
  assert.deepEqual(v,again);assert.equal(s.statuses.length,3);
  await assert.rejects(consumeRebaseline(p,r,latest),/Stale journal/);
  await assert.rejects(consumeRebaseline(p,saved,async()=>({runId:206,attempt:1})),/not transferable/);
  s.comment.unedited=false;
  await assert.rejects(consumeRebaseline(p,saved,latest),/Owner authorization missing, stale, edited, revoked or expired/);
});

test("ineligible changes or uncertain prior authorization cannot dispatch or post a fallback result",async()=>{
  const proof=/Both independently verified/, owner=/Owner authorization missing/, capture=/Latest capture is not/;
  for(const [mutate,why] of [
    [s=>{s.pull.body="same commit, changed checks";},proof],[s=>{s.pull.base.sha="c".repeat(40);},proof],
    [s=>{s.pull.head.repo.id++;},/Ineligible repository/],[s=>{s.collisions=2;},/exactly one open dev PR/],
    [s=>{s.comment.user.id++;},owner],[s=>{s.comment.unedited=false;},owner],[s=>{s.comment.issue_url+="/2";},owner],
    [s=>{s.comment.body=s.comment.body.split(" ").slice(0,3).join(" ");},owner],
    [s=>{s.comment.created_at=s.comment.updated_at=iso(5);},owner],[s=>{s.now+=3600000;},owner],
    [s=>{s.before.current.coverage="not-proven";},proof],[s=>{s.before.fingerprint=digest("other");},/fingerprint does not match/],
    [s=>{s.attempt++;},capture],
  ]){
    const {s,p}=fixture();mutate(s);
    await assert.rejects(reserveRebaseline(p,request),why);assert.equal(s.dispatches,0);assert.equal(s.statuses.length,0);
  }
});

test("queued duplicate, lost acknowledgment and unknown dispatch outcome stay reserved without replay",async()=>{
  for(const failed of ["block","rerunCapture","confirmDispatch"]){
    const {s,p}=fixture();
    const original=p[failed];p[failed]=async()=>{throw Error("lost");};
    await assert.rejects(reserveRebaseline(p,request),/lost/);
    assert.equal((await p.journal(head)).phase,"reserved");
    await assert.rejects(consumeRebaseline(p,await p.journal(head),latest),/Invalid rebaseline journal/);
    p[failed]=original;
    await assert.rejects(reserveRebaseline(p,{...request,controllerRun:204}),failed==="confirmDispatch"?/Latest capture is not/:/already has a reservation/);
    assert.equal(s.dispatches,failed==="confirmDispatch"?1:0);
  }
  const {s,p}=fixture();p.block=async()=>{s.pending=true;s.pull.draft=true;};
  await assert.rejects(reserveRebaseline(p,request),/Ineligible repository/);assert.equal(s.dispatches,0);
});

test("partial, tampered, old, unrelated, expired and replayed successor cases never become consumed",async()=>{
  const successor=/not the one authorized successor/, window=/during the authorization window/;
  for(const [mutate,why] of [
    [s=>{s.after.current.coverage="not-proven";},/Both independently verified/],
    [s=>{s.after.current.currentBasis=digest("third");},successor],
    [s=>{s.after.current.judgmentArtifact=s.before.current.judgmentArtifact;},successor],
    [s=>{s.after.lineage[1].judgeDigest=digest("another");},successor],
    [s=>{s.after.current.captureArtifact=s.before.current.captureArtifact;},successor],
    [s=>{s.after.current.captureAttempt++;},successor],[s=>{s.after.original.head="c".repeat(40);},successor],
    [s=>{s.now+=3600000;},/Owner authorization missing/],[s=>{s.statuses[0].creator.id++;},/Untrusted rebaseline journal/],
    [s=>{s.statuses[0].target_url+="&foo=1";},/record was modified/],
    [s=>{s.times={captureStart:Date.parse(iso(1500))};},window],[s=>{s.times={judgeCreated:Date.parse(iso(2100))};},window],
    [s=>{s.statuses.pop();},/Invalid rebaseline history/],[s=>{s.statuses.unshift({...s.statuses[0],id:9999});},/Invalid rebaseline history/],
    [s=>{s.attempt++;},/Latest capture is not/],
  ]){
    const {s,p}=fixture(),r=await reserveRebaseline(p,request);mutate(s);
    await assert.rejects(consumeRebaseline(p,r,latest),why);assert.ok(s.statuses.every(x=>x.state!=="success"));
  }
});

test("controller does not consume a stale snapshot captured between verification and consumption",async()=>{
  const {s,p}=fixture(),r=await reserveRebaseline(p,request);
  let count=0;
  await assert.rejects(consumeRebaseline(p,r,async()=>{
    if(++count===2) s.comment.unedited=false;
    return latest();
  }),/Owner authorization missing/);
  assert.equal((await p.journal(head)).phase,"dispatched");
});

test("trusted rollout requires both actual branch tips and the current workflow checkout",async()=>{
  for(const [main,dev,workflow] of [[head,base,base],[base,head,base],[base,base,head]]){
    const port=rebaselinePort({get:async path=>path===""?{...repo,default_branch:"main"}:({name:path.slice(10),commit:{sha:path.endsWith("main")?main:dev}})},{botId},{trustedBase:workflow});
    await assert.rejects(port.requireTrustedRollout(pull),/identical/);
  }
});

test("rebaseline writer is separated from the ordinary judge, non-owner or rerun attempts, and PR code",()=>{
  const workflow=readFileSync(new URL("../../workflows/screen-judge.yml",import.meta.url),"utf8").replace(/\r\n/g,"\n");
  const job=workflow.split("\n  rebaseline:\n")[1].split("\n  notify-shadow:\n")[0];
  assert.match(job,/group: screen-verdict-shadow\n      cancel-in-progress: false/);
  assert.match(job,/ref: \$\{\{ github.workflow_sha \}\}/);
  assert.match(job,/github.actor_id == '103489700'/);assert.match(job,/github.run_attempt == 1/);
  assert.doesNotMatch(job,/pull_request_target|refs\/pull|contents: write|statuses: write/);
  for(const v of workflow.split("\n  judge:\n").slice(1))assert.match(v.split("\n  controlled-rerun:\n")[0],/inputs.operation == 'judge'/);
  const env={GITHUB_REPOSITORY:repo.full_name,GITHUB_REPOSITORY_ID:String(repo.id),GITHUB_REPOSITORY_OWNER_ID:String(actor),
    GITHUB_REPOSITORY_OWNER:"Sangeok",GITHUB_ACTIONS:"true",RUNNER_ENVIRONMENT:"github-hosted",RUNNER_OS:"Linux",RUNNER_ARCH:"X64",
    GITHUB_REF_TYPE:"branch",GITHUB_JOB:"rebaseline",GITHUB_RUN_ID:"203",GITHUB_RUN_ATTEMPT:"1",GITHUB_ACTOR_ID:String(actor),
    GITHUB_TRIGGERING_ACTOR:"Sangeok",GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_REF:"refs/heads/dev",GITHUB_SHA:base,
    GITHUB_WORKFLOW_SHA:base,GITHUB_WORKFLOW_REF:repo.full_name+"/.github/workflows/screen-judge.yml@refs/heads/dev",GH_TOKEN:"ordinary"};
  assert.doesNotThrow(()=>validateScreenWorkflow(env,"rebaseline"));
  for(const [change,why] of [[{GITHUB_RUN_ATTEMPT:"2"},/original dispatch/],[{GITHUB_REF:"refs/pull/9/merge"},/trusted dev workflow/],
    [{GITHUB_ACTOR_ID:"1"},/original dispatch/],[{GITHUB_TRIGGERING_ACTOR:"someone"},/original dispatch/],[{GITHUB_WORKFLOW_SHA:head},/Invalid screen workflow checkout/]])
    assert.throws(()=>validateScreenWorkflow({...env,...change},"rebaseline"),why);
});
