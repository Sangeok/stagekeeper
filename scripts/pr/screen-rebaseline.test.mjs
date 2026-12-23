import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { context } from "./git-workspace.mjs";
import { verifyLocalRebaseline, withTrustedVerifier, SOURCE_FILES, hasRebaselineHistory } from "./screen-rebaseline.mjs";
import { screenJudgeStatus } from "./screen-judge-status.mjs";
import { requestMerge } from "./github-merge.mjs";

const base = "a".repeat(40), head = "b".repeat(40), hash = "3".repeat(64), repository = "Sangeok/stagekeeper";
const repo = { id:1350406315, full_name:repository, owner:{id:103489700} };
const pull = { number:776, state:"open", draft:false, merged:false, base:{ref:"dev",sha:base,repo},head:{ref:"harness/demo",sha:head,repo},body:"Here is the updated basis." };
const run = { id:700,run_attempt:1,status:"completed",conclusion:"failure",display_title:"screen judge #776 "+head,head_sha:base,head_branch:"dev",path:".github/workflows/screen-judge.yml",event:"workflow_dispatch" };
const proof = { state:"success",receipt:hash,judgeRun:700,judgeAttempt:1,publication:800 };
const get = async path => {
  if(path === "/pulls/776") return structuredClone(pull);
  if(path.startsWith("/pulls/776/files?")) return [{filename:"src/app/page.tsx",status:"modified"}];
  if(path.startsWith("/actions/workflows/screen-judge.yml/runs?")) return {workflow_runs:[run],total_count:1};
  if(path === "/branches/dev" || path === "/branches/main") return {name:path.split("/").pop(),commit:{sha:base}};
  throw new Error("Not a fixture GET: "+path);
};
const verify = (overrides={}) => verifyLocalRebaseline({
  ctx:{repository},port:{get,unedited:async()=>true},number:776,head,run,branch:"harness/demo",
  withVerifier:(_ctx,b,fn)=>{assert.equal(b,base);return fn(async()=>proof,371746115);},...overrides,
});

test("only the exact freshly re-proved stopped judge yields a receipt and never an override",async()=>{
  const verified=await verify();
  assert.deepEqual(verified,{...proof,number:776,head,base});
  const result=await screenJudgeStatus({get,number:776,head,probeRebaseline:async()=>true,verifyRebaseline:async()=>verified});
  assert.equal(result.refusal,null);
  assert.equal(result.override,null);
  assert.deepEqual(result.rebaseline,verified);
});

test("a plausible success status, incomplete result, or nonmatch cannot release a stop",async()=>{
  for(const value of [null,{state:"success"},{...proof,receipt:"v1"},{...proof,judgeRun:699},{...proof,judgeAttempt:2},{...proof,state:"failure"},{...proof,publication:null}]) {
    const result=await screenJudgeStatus({get,number:776,head,probeRebaseline:async()=>true,verifyRebaseline:()=>verify({withVerifier:(_c,_b,fn)=>fn(async()=>value,371746115)})});
    assert.equal(result.refusal,"screen-judge-stopped");
    assert.equal(result.override,null);
  }
  const result=await screenJudgeStatus({get,number:776,head,probeRebaseline:async()=>true,verifyRebaseline:()=>{ throw new Error("untrusted source or missing authorization"); }});
  assert.equal(result.refusal,"screen-judge-stopped");
});

test("changed base, head, body, separate main, or wrong repository leaves a held judge stopped",async()=>{
  const other = "c".repeat(40);
  for(const change of ["base","head","body","branch","main","repository"]) {
    let reads=0;
    const port={get:async p=>{
      const v=await get(p);
      if(p==="/branches/main" && change==="main") v.commit.sha=other;
      if(p==="/pulls/776" && ++reads===2) {
        if(change==="base" || change==="head") v[change].sha=other;
        if(change==="branch") v.head.ref="different";
        if(change==="body") v.body="Other expectations.";
        if(change==="repository") v.head.repo.id++;
      }
      return v;
    }};
    await assert.rejects(()=>verify({port}), {message:"No verifiable rebaseline for this stopped judgment"});
  }
});

test("read-only standalone controller is taken from the exact commit, not mutable working files",async t=>{
  const root=mkdtempSync(join(tmpdir(),"stagekeeper-local-rebaseline-test-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"});
  git("init","--quiet");
  git("config","user.email","fixture@example.invalid"); git("config","user.name","fixture");
  git("remote","add","origin","https://github.com/Sangeok/stagekeeper.git");
  for(const f of SOURCE_FILES){
    const path=join(root,f); mkdirSync(dirname(path),{recursive:true});
    const content=f.endsWith("/rebaseline-port.mjs")?'import {pin} from "./basis.mjs";export const verifyPublishedRebaseline = () => pin;':
      f.endsWith("/installation-token.mjs")?'export const SCREEN_APP_IDENTITY={botId:371746115};':
      f.endsWith("/basis.mjs")?'export const pin="committed";':'export {};';
    writeFileSync(path,content);
  }
  git("add","."); git("commit","-qm","trusted fixture");
  const oid=git("rev-parse","HEAD").trim(),ctx=await context(root);
  writeFileSync(join(root,".github/actions/screen-judge/basis.mjs"),'export const pin="uncommitted";');
  assert.equal(await withTrustedVerifier(ctx,oid,async fn=>fn()),"committed");
  await assert.rejects(()=>withTrustedVerifier(ctx,"0".repeat(40),async fn=>fn()), {message:"No verifiable rebaseline for this stopped judgment"});
  git("commit","--allow-empty","-qm","different control revision");
  await assert.rejects(()=>withTrustedVerifier(ctx,oid,async fn=>fn()), {message:"No verifiable rebaseline for this stopped judgment"});
});

test("last verification compares the whole proof before the merge endpoint is called",async()=>{
  const record={pr:{number:776},release:{head}};
  const checked={...proof,head,base,number:776}; let puts=0;
  const ctx={repository,ports:{github:{request:async(method,route,payload)=>{
    assert.equal(method,"PUT"); assert.equal(route,"repos/"+repository+"/pulls/776/merge"); assert.equal(payload.sha,head); puts++;
    return {status:200,data:{merged:true,sha:base}};
  }}}};
  for(const verifyAgain of [async()=>({...checked,receipt:"4".repeat(64)}),async()=>({...checked,base:head}),async()=>{throw new Error("evidence unavailable");}]) {
    assert.equal(await requestMerge(ctx,record,{verified:checked,verifyAgain}),"proof-changed"); assert.equal(puts,0);
  }
  assert.equal(await requestMerge(ctx,record,{verified:checked,verifyAgain:async()=>({...checked})}),"accepted");
  assert.equal(puts,1);
});

test("a rebaseline history takes precedence over later green, legacy overrides, or a now-empty scope",async()=>{
  for(const legacyOverride of [null, "judge-wrong", "screen-wrong", "intent-changed", "not-capturable"]) {
    for(const ordinary of ["success", "failure"]) {
      const result=await screenJudgeStatus({number:776,head,override:legacyOverride,probeRebaseline:async()=>true,
        get:async path=>path.includes("/files?") ? [] : {workflow_runs:[{...run,conclusion:ordinary}]},
        verifyRebaseline:async()=>{ throw new Error("reservation revoked or expired"); }});
      assert.ok(result.refusal);
      assert.equal(result.override,null);
    }
  }
  const unknown=await screenJudgeStatus({number:776,head,probeRebaseline:async()=>{throw new Error("unavailable");},get:async()=>[]});
  assert.ok(unknown.refusal);
  const absent=await screenJudgeStatus({number:776,head,probeRebaseline:async()=>false,get:async()=>[]});
  assert.equal(absent.refusal,null);
});

test("ordinary merge with late, unknown or incomplete rebaseline history does not send PUT",async()=>{
  const record={pr:{number:776},release:{head}}; let puts=0;
  const ctx={repository,ports:{github:{request:async()=>{puts++;return {status:200,data:{merged:true,sha:base}};}}}};
  for(const stillAbsent of [async()=>false, async()=>{ throw new Error("not observable"); }]) {
    assert.equal(await requestMerge(ctx,record,{stillAbsent}),"proof-changed");assert.equal(puts,0);
  }
  assert.equal(await requestMerge(ctx,record,{stillAbsent:async()=>true}),"accepted");assert.equal(puts,1);
});


test("journal discovery only treats a completely enumerated exact-head listing without a marker as absent",async()=>{
  const rows = Array.from({length:100},(_,i)=>({id:1000-i,context:"ordinary"}));
  const probe = pages => hasRebaselineHistory(async path=>{
    assert.ok(path.startsWith("/commits/"+head+"/statuses?per_page=100&page="));
    return pages[Number(path.split("=").at(-1))-1];
  },head);
  assert.equal(await probe([rows,[]]),false);
  assert.equal(await probe([rows,[{id:799,context:"StageKeeper/Screen-Rebaseline-Intent",creator:{id:123}}]]),true);
  for(const pages of [[null],[rows,rows],[rows,[{id:799}]]]) await assert.rejects(()=>probe(pages), {message:"No verifiable rebaseline for this stopped judgment"});
  await assert.rejects(()=>hasRebaselineHistory(async path=>{
    const n=Number(path.split("=").at(-1)); return rows.map((r,i)=>({...r,id:n*100+i}));
  },head), {message:"Unable to establish absence of a rebaseline journal"});
});

test("without a v2 journal no legacy override can certify a held, stale or unreadable screen judgment",async()=>{
  const sha="a".repeat(64);
  for(const override of [null,"intent-changed","judge-wrong","not-capturable","screen-wrong"]){
    const args={get,number:776,head,override,probeRebaseline:async()=>false,
      ordinaryPull:async()=>({declaresScreens:true,createdAt:"2026-12-01T00:00:00Z"})};
    for(const classification of [async()=>({kind:"blocked"}),async()=>{throw Error("archive unavailable");}])
      assert.ok((await screenJudgeStatus({...args,classifyOrdinary:classification})).refusal);
    if(override==="judge-wrong") {
      const actual=await screenJudgeStatus({...args,classifyOrdinary:async()=>({kind:"mismatch",token:sha})});
      assert.equal(actual.refusal,null);assert.equal(actual.override,override);assert.equal(actual.ordinaryToken,sha);
    }
  }
});

test("removing body-only screen checks cannot turn this head's judge history into a verified out-of-scope success",async()=>{
  const target=async(runs,declaresScreens,kind)=>{
    return screenJudgeStatus({number:776,head,override:"judge-wrong",probeRebaseline:async()=>false,
      ordinaryPull:async()=>({declaresScreens,createdAt:"2026-12-01T00:00:00Z"}),
      get:async p=>p.includes("/files?")?[]:{workflow_runs:runs,total_count:runs.length},classifyOrdinary:async()=>({kind,token:"a".repeat(64)})});
  };
  assert.equal((await target([],false)).refusal,null);
  assert.equal((await target([],true)).refusal,"screen-judge-missing");
  assert.equal((await target([run],false,"mismatch")).refusal,"screen-judge-stopped");
  assert.equal((await target([{...run,status:"in_progress"}],false)).refusal,"screen-judge-running");
  assert.equal((await target([{...run,conclusion:"success"}],false,"blocked")).refusal,"screen-judge-unverified");
  assert.equal((await target([{...run,conclusion:"success"}],false,"match")).refusal,null);
});


test("unreadable or incomplete journal-free judge history cannot establish that a screen was never judged",async()=>{
  const args={number:776,head,ordinaryPull:async()=>({declaresScreens:false,createdAt:"2026-12-01T00:00:00Z"}),
    probeRebaseline:async()=>false,classifyOrdinary:async()=>({kind:"blocked"})};
  for(const result of [{workflow_runs:[]},{workflow_runs:[],total_count:1},{workflow_runs:[run,run],total_count:2}]) {
    const actual=await screenJudgeStatus({...args,get:async p=>p.includes("/files?")?[]:result});
    assert.equal(actual.refusal,"screen-judge-unverified");
  }
});

test("an incomplete title or a repeated unrelated judge ID on the next page cannot exempt local completion",async()=>{
  const first=Array.from({length:100},(_,i)=>({id:i+1000,display_title:"other valid run "+i}));
  for(const last of [{id:1200},{id:1200,display_title:"   "},first[0]]){
    const outcome=await screenJudgeStatus({number:776,head,probeRebaseline:async()=>false,
      ordinaryPull:async()=>({declaresScreens:false,createdAt:"2026-12-01T00:00:00Z"}),
      get:async url=>url.includes("/files?")?[]:{total_count:101,workflow_runs:url.endsWith("page=1")?first:[last]}});
    assert.equal(outcome.refusal,"screen-judge-unverified");
  }
});
