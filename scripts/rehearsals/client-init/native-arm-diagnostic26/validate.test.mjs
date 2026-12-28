import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateBoth, canRunNext, inventories } from "./validate.mjs";
const refs={version:"1.2.3",candidate:"4".repeat(40),previous:"5".repeat(40),template:"6".repeat(40)};
function fixture(mode) {
 const uid=mode==="new-user"?20101:20102,port=mode==="new-user"?45431:45432;
 const home="/Users/sknative"+(mode==="new-user"?"n":"u")+"123456789";
 const summary={client:"claude",clientVersion:"2.1.358",pluginVersion:refs.version,osVersion:"26.2",os:"darwin-arm64",scenario:mode,pluginSource:"github-branch",pluginCommit:refs.candidate,templatesCommit:refs.template,steps:inventories[mode].map(step=>({step,result:"pass"})),seconds:11,result:"pass"};
 if(mode==="update")summary.previousCommit=refs.previous;
 return {setup:"ready",cleanup:"true",rawExit:"0",smokeExit:"0",db:JSON.stringify({counts:{users:0,projects:0,templates:0,releases:0,deployments:0},channels:[{id:"default",activeReleaseId:null,revision:0,mode:"legacy",legacyWritesBlocked:false}],systemId:mode==="new-user"?"1234567890123456789":"1234567890123456790",dataDirectory:home+"/tmp/pgdata",endpoint:{host:"127.0.0.1",port,dbuser:"postgres",database:"stagekeeper_test_e2e",version:180004},ownerUid:uid,postmasterPid:mode==="new-user"?301:302}),keychain:home+"/Library/Keychains/stagekeeper-smoke.keychain-db",stdout:JSON.stringify(summary),cli:"2.1.358 (Claude Code)",uid:String(uid),port:String(port),home};
}
const fixtures=()=>({"new-user":fixture("new-user"),update:fixture("update")});
const evaluate=(f,isolation=true)=>evaluateBoth(f,refs,isolation);
test("two exact independently identified passing summaries are required",()=>{
 assert.equal(inventories["new-user"].length,23);
 assert.equal(inventories.update.length,22);
 assert.equal(evaluate(fixtures()).ok,true);
});
for (const mode of ["new-user","update"]) {
 test("ordinary "+mode+" assertion failure does not become a green receipt",()=>{
  const data=fixtures(),r=data[mode],s=JSON.parse(r.stdout);
  s.result="fail";s.failure=s.steps.at(-1).step;s.steps.at(-1).result="fail";
  r.rawExit="1";r.smokeExit="1";r.stdout=JSON.stringify(s);
  assert.equal(canRunNext(r),true);
  const result=evaluate(data);assert.equal(result.ok,false);
  assert.equal(result.legs.find(x=>x.mode===mode).ok,false);
  assert.equal(result.legs.find(x=>x.mode!==mode).ok,true);
 });
 for(const mutate of [
  r=>{r.rawExit="1"},
  r=>{r.smokeExit="1"},
  r=>{r.stdout=null},
  r=>{r.stdout="{"},
  r=>{r.stdout=JSON.stringify({...JSON.parse(r.stdout),result:"skip"})},
  r=>{const s=JSON.parse(r.stdout);s.steps.pop();r.stdout=JSON.stringify(s)},
  r=>{const s=JSON.parse(r.stdout);s.steps.push(s.steps[0]);r.stdout=JSON.stringify(s)},
  r=>{const s=JSON.parse(r.stdout);s.steps[1].result="skip";r.stdout=JSON.stringify(s)},
  r=>{r.stdout=JSON.stringify({...JSON.parse(r.stdout),pluginCommit:"0".repeat(40)})},
  r=>{r.stdout=JSON.stringify({...JSON.parse(r.stdout),templatesCommit:"1".repeat(40)})},
  r=>{r.stdout=JSON.stringify({...JSON.parse(r.stdout),os:"darwin-x64"})},
  r=>{r.stdout=JSON.stringify({...JSON.parse(r.stdout),osVersion:"15.8.3"})},
  r=>{r.stdout=JSON.stringify({...JSON.parse(r.stdout),osVersion:"27.0"})},
  r=>{r.setup=null},
  r=>{r.cleanup="false"},
  r=>{const d=JSON.parse(r.db);d.counts.releases=1;r.db=JSON.stringify(d)},
  r=>{r.keychain="/Users/runner/Library/Keychains/login.keychain-db"},
  r=>{const d=JSON.parse(r.db);d.endpoint.port=5432;r.db=JSON.stringify(d)},
  r=>{const d=JSON.parse(r.db);d.ownerUid=999;r.db=JSON.stringify(d)},
  r=>{const d=JSON.parse(r.db);d.endpoint.version=170004;r.db=JSON.stringify(d)},
 ]) {
  test(mode+" rejects missing/skipped/stale/unsafe evidence variant "+mutate.toString(),()=>{
   const data=fixtures();mutate(data[mode]);assert.equal(evaluate(data).ok,false);
  });
 }
}
test("second scenario missing after unsafe setup fails closed",()=>{
 const f=fixtures();f["new-user"].cleanup="false";delete f.update;
 assert.equal(canRunNext(f["new-user"]),false);
 assert.equal(evaluate(f,false).ok,false);
});
test("both scenario receipts cannot share the same DB cluster or native home",()=>{
 const f=fixtures(),db=JSON.parse(f.update.db);db.systemId=JSON.parse(f["new-user"].db).systemId;f.update.db=JSON.stringify(db);
 assert.equal(evaluate(f).ok,false);
 const g=fixtures();g.update.home=g["new-user"].home;
 assert.equal(evaluate(g).ok,false);
});
test("cross-user isolation evidence must be present",()=>assert.equal(evaluate(fixtures(),false).ok,false));
test("wrong previous plugin commit on update rejected",()=>{
 const f=fixtures();f.update.stdout=JSON.stringify({...JSON.parse(f.update.stdout),previousCommit:"2".repeat(40)});
 assert.equal(evaluate(f).ok,false);
});
test("incomplete setup cannot hand off even if cleanup succeeded",()=>{
 const r=fixture("new-user");r.setup=null;assert.equal(canRunNext(r),false);
});
test("requires the manifest version for this candidate",()=>{
 const r=fixtures();assert.equal(evaluateBoth(r,{...refs,version:"1.2.4"},true).ok,false);
});
