import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";

import { inspectHeldChain, readHeldArtifactJson } from "./held-chain.mjs";
import { basisDigest } from "./verdict.mjs";
import { basisKey, captureName, digest, receiptName } from "./shadow-policy.mjs";
import { makeHeldEvidence } from "./held-evidence.mjs";
const repo="Sangeok/stagekeeper", ref={ id:1350406315,full_name:repo };
const head="a".repeat(40),base="b".repeat(40),pastHead="d".repeat(40);
function example(withLegacy=false) {
  const route="/ready", pr=9, pull={number:pr,state:"open",draft:false,base:{ref:"dev",sha:base,repo:ref},head:{sha:head,repo:ref},body:"corrected",
    created_at:"2026-12-23T01:00:00Z"};
  const records=new Map(), routes=new Map(), runs=[];
  const api=(k,v)=>{routes.set(k,v);return v;};
  const judgeWorkflow=api("/actions/workflows/screen-judge.yml",{id:81,path:".github/workflows/screen-judge.yml"});
  const captureWorkflow=api("/actions/workflows/screen-capture.yml",{id:82,path:".github/workflows/screen-capture.yml"});
  const addr=(id,n)=>"/actions/runs/"+id+"/attempts/"+n;
  const ar=(id,list)=>api("/actions/runs/"+id+"/artifacts?per_page=100&page=1",{total_count:list.length,artifacts:list});
  const item=(id,name,content)=>{records.set(id,content); return {id,name,expired:false,size_in_bytes:1024,digest:"sha256:"+digest(content)};};
  let old;
  for(const [id,sha,cap,isOrigin] of [[101,pastHead,50,true],...(withLegacy?[[151,head,120,false]]:[]),[201,head,150,false]]) {
    const p={...pull,head:{sha,repo:ref}}, sources=[{id:"summary",text:isOrigin?"Old":"New"}];
    const checks=[{source:"summary",target:route,statement:sources[0].text}];
    const screenChecks={version:1,checks,subjects:[{target:route,sceneDigest:null}]};
    const basis={sources,screenChecks,digest:basisDigest(sources,screenChecks)};
    if(isOrigin) old=basis.digest;
    const shots=[375,1280].map(width=>({route,width,name:"ready."+width,result:"changed",pictures:{head:"images/ready."+width+".head.png"}}));
    const report={headSha:sha,baseSha:base,runId:String(cap),artifact:captureName(sha,1),results:shots,errors:[],skipped:[],retainedHeadTargets:[route]};
    const j={schemaVersion:1,pr,head:sha,runId:id,captureRun:cap,previousRun:isOrigin?null:withLegacy&&id===201?151:101,heldBasis:old,basis,
      decision:{stop:true,reasons:[isOrigin?"mismatch":"basis-changed"]},toolsChanged:false,failure:null,dropped:[],noScene:[],
      statements:[{number:1,source:"summary",target:route,text:sources[0].text}],
      screens:shots.map(({name,route,width,result})=>({name,route,width,result,verdict:isOrigin?"mismatch":"match",answers:[{number:1,verdict:isOrigin?"not_held":"held"}]}))};
    const a=item(cap*10,captureName(sha,1),report);
    const r={version:1,pr,head:sha,base,basis:basisKey(p),judgeRun:id,judgeAttempt:1,captureRun:cap,captureAttempt:1,captureArtifact:a.id,
      verdict:isOrigin?"mismatch":id===151?"basis-changed":"indeterminate",judgment:digest(j)};
    const c=api(addr(cap,1),{id:cap,run_attempt:1,path:captureWorkflow.path,event:"pull_request",head_sha:sha,status:"completed",conclusion:"success",
      repository:ref,head_repository:ref,workflow_id:captureWorkflow.id,pull_requests:[{number:pr,head:{sha,repo:ref},base:{ref:"dev",sha:base,repo:ref}}]});
    ar(cap,[a]);
    const run=api(addr(id,1),{id,run_attempt:1,workflow_id:judgeWorkflow.id,path:judgeWorkflow.path,event:"workflow_dispatch",head_branch:"dev",
      head_sha:base,status:"completed",conclusion:"failure",repository:ref,head_repository:ref,display_title:"screen judge #9 "+sha});
    api("/actions/runs/"+id,run); runs.unshift(run);
    const rArtifact=item(id*10+1,receiptName(pr,sha,1),r), jArtifact=item(id*10+2,"screen-judge-"+pr+"-"+sha,j);
    const hs=makeHeldEvidence({repo,pull:p,capture:c,report,artifact:a,receipt:r,judgment:j,result:{previousUnread:false,toolsChanged:false,unreadDocs:[]}});
    const hArtifact=item(id*10+3,"screen-held-"+pr+"-"+sha+"-attempt-1",hs);
    ar(id,isOrigin||id===151?[rArtifact,jArtifact]:[rArtifact,jArtifact,hArtifact]);
  }
  api("/pulls/9",pull);
  const port={get:async path=>{
    if(path.startsWith("/actions/workflows/screen-judge.yml/runs?"))return {total_count:runs.length,workflow_runs:runs};
    if(!routes.has(path))throw Error("Unexpected "+path);return routes.get(path);},
    readArtifactJson: async a=>structuredClone(records.get(a.id))};
  return {input:{repo,pull,runId:201,attempt:1,port}, records,runs,routes};
}
test("an exact pre-feature origin can anchor a later held snapshot without manufacturing historical approval",async()=>{
  const {input}=example(); const res=await inspectHeldChain(input);
  assert.equal(res.original.runId,101); assert.equal(res.current.runId,201);
  assert.equal(res.original.judgmentArtifact,1012); assert.equal(res.current.judgmentArtifact,2013);
  assert.equal(res.original.heldBasis,res.current.heldBasis); assert.notEqual(res.current.heldBasis,res.current.currentBasis);
  assert.equal(res.current.basisKey,basisKey(input.pull)); assert.match(res.fingerprint,/^[a-f0-9]{64}$/);
  assert.equal(res.fingerprint,(await inspectHeldChain(input)).fingerprint);
});
test("ambiguous, expired, foreign or incomplete provenance cannot certify the transition",async()=>{
  const mutations=[
    e=>e.records.get(1012).decision.reasons.push("unexpected"),
    e=>e.routes.get("/actions/runs/101/artifacts?per_page=100&page=1").artifacts[1].expired=true,
    e=>e.routes.get("/actions/runs/101/artifacts?per_page=100&page=1").artifacts.push(e.routes.get("/actions/runs/101/artifacts?per_page=100&page=1").artifacts[1]),
    e=>e.records.get(2013).coverage="not-proven", e=>e.records.get(2013).judgment.heldBasis="9".repeat(64),
    e=>e.routes.get("/actions/runs/201/attempts/1").workflow_id=93,
    e=>e.routes.get("/actions/runs/150/attempts/1").head_repository={id:77,full_name:"other/repo"},
    e=>e.routes.get("/actions/runs/150/attempts/1").pull_requests=[],
    e=>e.routes.get("/actions/runs/201").run_attempt=2,
    e=>e.input.pull.body="new edit",e=>e.routes.get("/actions/runs/101").head_sha=head,
    e=>e.runs.unshift({...e.runs[0],id:301}), e=>e.runs.splice(1,0,{...e.runs[1],id:151}),
    e=>e.routes.get("/actions/runs/201/artifacts?per_page=100&page=1").artifacts.pop()
  ];
  for (const mutate of mutations){const e=example();mutate(e);await assert.rejects(inspectHeldChain(e.input),/Held screen evidence:/,mutate.toString());}
});

test("an exact permitted successor can inspect the already held evidence; later judgments or a different successor cannot",async()=>{
  const e=example();e.runs.unshift({...e.runs[0],id:305});
  await assert.rejects(inspectHeldChain(e.input),/latest expected STOP/);
  assert.equal((await inspectHeldChain({...e.input,laterJudge:{runId:305,attempt:1}})).original.runId,101);
  await assert.rejects(inspectHeldChain({...e.input,laterJudge:{runId:306,attempt:1}}),/new judge identity changed/);
  e.runs.unshift({...e.runs[0],id:309});
  await assert.rejects(inspectHeldChain({...e.input,laterJudge:{runId:309,attempt:1}}),/latest expected STOP/);
});
test("read held artifact checks the GitHub byte digest and accepts only one expected JSON member",()=>{
  // The production helper uses unzip on the Ubuntu judge; keep this contract independent of a host ZIP command.
  const single=Buffer.from("UEsDBBQAAAAAAK1ul12JFAhFDQAAAA0AAAAKAAAAanVkZ2UuanNvbnsic3RvcCI6dHJ1ZX1QSwECFAMUAAAAAACtbpddiRQIRQ0AAAANAAAACgAAAAAAAAAAAAAAgAEAAAAAanVkZ2UuanNvblBLBQYAAAAAAQABADgAAAA1AAAAAAA=","base64"), multiple=Buffer.from("UEsDBBQAAAAAAK1ul12JFAhFDQAAAA0AAAAKAAAAanVkZ2UuanNvbnsic3RvcCI6dHJ1ZX1QSwMEFAAAAAAArW6XXUO/pqMCAAAAAgAAAAoAAABvdGhlci5qc29ue31QSwECFAMUAAAAAACtbpddiRQIRQ0AAAANAAAACgAAAAAAAAAAAAAAgAEAAAAAanVkZ2UuanNvblBLAQIUAxQAAAAAAK1ul11Dv6ajAgAAAAIAAAAKAAAAAAAAAAAAAACAATUAAABvdGhlci5qc29uUEsFBgAAAAACAAIAcAAAAF8AAAAAAA==","base64");
  let bytes=single;
  const artifact=()=>({id:42,size_in_bytes:bytes.length,digest:"sha256:"+createHash("sha256").update(bytes).digest("hex")});
  const execute=(cmd,args,opts)=>{
    if (cmd==="gh")return bytes;
    assert.equal(cmd,"unzip");assert.deepEqual(Object.keys(opts.env),["PATH"]);
    if (args[0]==="-Z1") return bytes===single?"judge.json\n":"judge.json\nother.json\n";
    assert.deepEqual([args[0],args[2]],["-p","judge.json"]);return '{"stop":true}';
  };
  assert.deepEqual(readHeldArtifactJson(repo,artifact(),"judge.json",{execute}),{stop:true});
  assert.throws(()=>readHeldArtifactJson(repo,{...artifact(),digest:"sha256:"+"a".repeat(64)},"judge.json",{execute}),/digest/);
  bytes=multiple;assert.throws(()=>readHeldArtifactJson(repo,artifact(),"judge.json",{execute}),/member/);
});

test("GitHub may update an old capture's nested PR refs; its immutable capture report, repo ids and attempt must still bind the historical STOP",async()=>{
  const e=example(), oldCapture=e.routes.get("/actions/runs/50/attempts/1"), original=e.records.get(500);
  oldCapture.pull_requests[0].head.sha=head;
  assert.equal((await inspectHeldChain(e.input)).original.head,pastHead);
  original.headSha=head;
  await assert.rejects(inspectHeldChain(e.input),/capture report/);
  original.headSha=pastHead; original.baseSha=pastHead;
  await assert.rejects(inspectHeldChain(e.input),/capture report/);
  original.baseSha=base; oldCapture.pull_requests[0].head.repo={...ref,id:99};
  await assert.rejects(inspectHeldChain(e.input),/PR association/);
});
test("current scoped coverage cannot be certified from a substituted capture report even when its head/base/run match",async()=>{
  const e=example(), report=e.records.get(1500);
  e.records.set(1500,{...report,results:report.results.slice(0,1)});
  await assert.rejects(inspectHeldChain(e.input),/captured matrix/);
});

test("a report copied from an older attempt of the same capture is not new evidence",async()=>{
  const e=example(),report=e.records.get(1500);
  e.records.set(1500,{...report,artifact:"screen-capture-"+head+"-attempt-99"});
  await assert.rejects(inspectHeldChain(e.input),/historical capture report/);
});

test("a legacy 780 changed-basis receipt is a historical STOP, never the complete corrected candidate",async()=>{
  const e=example(true), verified=await inspectHeldChain(e.input);
  assert.deepEqual(verified.lineage.map(row=>row.runId),[201,151,101]);
  e.runs.shift();await assert.rejects(inspectHeldChain({...e.input,runId:151}),/current exact scoped STOP required/);
});

test("a malformed title from the listed workflow is not an unrelated or absent predecessor",async()=>{
  const e=example();e.runs.push({id:71,display_title:" "});
  await assert.rejects(inspectHeldChain(e.input),/unreadable judge history/);
});
