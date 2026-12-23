import assert from "node:assert/strict";
import test from "node:test";
import {basisDigest} from "./verdict.mjs";
import {basisKey,captureName,digest,receiptName} from "./shadow-policy.mjs";
import {classifyOrdinaryStop,readOrdinaryDisposition,readOrdinaryStop} from "./ordinary-disposition.mjs";

function fixture(){
  const repo={id:1350406315,full_name:"Sangeok/stagekeeper"}, head="a".repeat(40),base="b".repeat(40);
  const pull={number:8,state:"open",draft:false,created_at:"2026-12-01T00:00:00Z",body:"## Summary\nNeeds review",
    base:{ref:"dev",sha:base,repo},head:{sha:head,repo}};
  const jPath=".github/workflows/screen-judge.yml",cPath=".github/workflows/screen-capture.yml";
  const judge={id:42,run_attempt:1,workflow_id:2,path:jPath,event:"workflow_dispatch",head_branch:"dev",head_sha:base,
    display_title:"screen judge #8 "+head,status:"completed",conclusion:"failure",repository:repo,head_repository:repo};
  const capture={id:41,run_attempt:1,workflow_id:3,path:cPath,event:"pull_request",head_sha:head,status:"completed",conclusion:"success",
    repository:repo,head_repository:repo,pull_requests:[{number:8,head:{sha:head},base:{ref:"dev",sha:base}}]};
  const sources=[{id:"summary",text:"Needs review"}], bd=basisDigest(sources);
  const judgment={schemaVersion:1,pr:8,head,runId:42,captureRun:41,previousRun:null,basis:{sources,digest:bd},toolsChanged:false,
    failure:null,screens:[{verdict:"mismatch",answers:[{verdict:"not_held"}]}],decision:{stop:true,reasons:["mismatch"]},noScene:[],heldBasis:bd};
  const receipt={version:1,pr:8,head,base,basis:basisKey(pull),judgeRun:42,judgeAttempt:1,captureRun:41,captureAttempt:1,captureArtifact:7,
    judgment:digest(judgment),verdict:"mismatch"};
  const make=(id,name,run)=>({id,name,expired:false,size_in_bytes:100,digest:"sha256:"+digest(id),workflow_run:{id:run}});
  const files=[make(5,receiptName(8,head,1),42),make(6,"screen-judge-8-"+head,42)],caps=[make(7,captureName(head,1),41)];
  const captures=[capture],judges=[judge],response=(rows,key)=>({[key]:structuredClone(rows),total_count:rows.length});
  const port={async get(route){
    if(route==="/actions/workflows/screen-judge.yml")return{id:2,path:jPath};
    if(route==="/actions/workflows/screen-capture.yml")return{id:3,path:cPath};
    if(route==="/actions/runs/42")return structuredClone(judge);
    if(route==="/actions/runs/41")return structuredClone(capture);
    if(route==="/pulls/8")return structuredClone(pull);
    if(route.startsWith("/actions/runs/42/artifacts?"))return response(files,"artifacts");
    if(route.startsWith("/actions/runs/41/artifacts?"))return response(caps,"artifacts");
    if(route.startsWith("/actions/workflows/screen-capture.yml/runs?"))return response(captures,"workflow_runs");
    if(route.startsWith("/actions/workflows/screen-judge.yml/runs?"))return response(judges,"workflow_runs");
    throw Error("fixture route absent");
  },async readArtifactJson(a,name){
    if(a.id===5 && name==="receipt.json")return structuredClone(receipt);
    if(a.id===6 && name==="judge.json")return structuredClone(judgment);
    throw Error("fixture artifact absent");
  }};
  return{input:{repo:repo.full_name,port,pull,judge,receipt,receiptId:5},judgment,receipt,capture,files,caps,judges,captures,
    seal:()=>{receipt.judgment=digest(judgment);}};
}

test("only authentic complete ordinary artifacts certify match, same-basis mismatch or pure no-scene",async()=>{
  for(const result of ["mismatch","no-scene","match"]){
    const f=fixture();
    if(result==="no-scene"){f.receipt.verdict="indeterminate";f.judgment.noScene=[1];f.judgment.decision.reasons=["no-scene"];f.judgment.screens=[];}
    if(result==="match"){f.receipt.verdict="match";f.input.judge.conclusion="success";f.judgment.decision={stop:false,reasons:[]};
      f.judgment.heldBasis=null;f.judgment.screens=[{verdict:"match",answers:[{verdict:"held"}]}];}
    f.seal();
    assert.equal(await readOrdinaryStop(f.input),result);
    assert.match((await readOrdinaryDisposition(f.input)).token,/^[0-9a-f]{64}$/);
  }
});

test("v1 held, older indeterminate STOP, and concurrent mismatch on a changed basis require rebaseline",async()=>{
  for(const alter of [
    f=>{f.receipt.verdict="basis-changed";},
    f=>{f.receipt.verdict="indeterminate";f.receipt.holdReason="basis-changed";},
    f=>{f.judgment.heldBasis="d".repeat(64);},
    f=>{f.judgment.decision.reasons=["basis-changed"];},
    f=>{f.receipt.verdict="indeterminate";f.judgment.decision.reasons=["failure"];f.judgment.failure="unavailable";},
    f=>{f.judgment.toolsChanged=true;},
    f=>{f.receipt.base="d".repeat(40);},
    f=>{f.receipt.basis=digest("old description");}
  ]){
    const f=fixture();alter(f);f.seal();
    assert.equal(classifyOrdinaryStop({...f.input,judgment:f.judgment}),"blocked");
    assert.equal(await readOrdinaryStop(f.input),"blocked");
  }
});

test("unavailable archive, unseen predecessor, new attempt, or conflicting observed receipt cannot classify ordinary evidence",async()=>{
  for(const change of [
    f=>{f.files[0].expired=true;},f=>{f.files[1].workflow_run.id++;},f=>{f.files.push({...f.files[0],id:20});},
    f=>{f.judges.push({id:13});},f=>{f.judges.push({...f.input.judge,id:39});},f=>{f.captures.push({...f.capture,id:45});},
    f=>{f.caps[0].digest="missing";},f=>{f.input.receiptId++;},
    f=>{f.input.receipt={...f.receipt,verdict:"match"};},f=>{f.input.judge.workflow_id++;},
  ]){
    const f=fixture();change(f);
    await assert.rejects(()=>readOrdinaryDisposition(f.input),{message:"Ordinary screen evidence unavailable"});
  }
});
