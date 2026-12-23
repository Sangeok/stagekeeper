import test from "node:test";
import assert from "node:assert/strict";
import { basisKey,captureName,digest,makeReceipt,receiptName,CONTEXT } from "./shadow-policy.mjs";
import { basisDigest } from "./verdict.mjs";
import { makeHeldEvidence } from "./held-evidence.mjs";
import { inspectHeldChain } from "./held-chain.mjs";
import { planRebaseline } from "./rebaseline-plan.mjs";
import { reserveRebaseline } from "./rebaseline-controller.mjs";
import { rebaselinePort,verifyPublishedRebaseline } from "./rebaseline-port.mjs";
import { REBASELINE_CONTEXT,rebaselineStatus } from "./rebaseline-journal.mjs";
import { SCREEN_APP_IDENTITY } from "./installation-token.mjs";
import { observe,reconcile } from "./shadow.mjs";

const repo="Sangeok/stagekeeper", ref={full_name:repo,id:1350406315,owner:{id:103489700}},
  head="a".repeat(40),base="b".repeat(40),origin="c".repeat(40), pr=9;
const t=sec=>new Date(1750000000000+sec*1000).toISOString();
function fixture({ordinary=false}={}){
  const pull={number:pr,state:"open",draft:false,changed_files:1,body:"corrected",base:{ref:"dev",sha:base,repo:ref},
    head:{sha:head,repo:ref},created_at:t(0)};
  const docs=new Map(), paths=new Map(), captures=[], judges=[], statuses=[];
  let originalBasis, statusId=0, time=8, requests=0;
  const set=(p,v)=>{paths.set(p,v);return v;};
  const data=(run,id,name,v,stamp)=>{
    docs.set(id,v);
    const a={id,name,workflow_run:{id:run},expired:false,created_at:t(stamp),digest:"sha256:"+digest(v),size_in_bytes:1000};
    set("/actions/artifacts/"+id,a);
    const key="/actions/runs/"+run+"/artifacts?per_page=100&page=1";
    const list=paths.get(key)?.artifacts??[]; list.push(a);set(key,{total_count:list.length,artifacts:list});return a;
  };
  const jw=set("/actions/workflows/screen-judge.yml",{id:90,path:".github/workflows/screen-judge.yml"});
  const cw=set("/actions/workflows/screen-capture.yml",{id:91,path:".github/workflows/screen-capture.yml"});
  const add=(run,cap,capAttempt,sha,prev,isOrigin,stamp)=>{
    const p={...pull,head:{sha,repo:ref}}, text=isOrigin?"old claim":"corrected claim", target="/ready";
    const sources=[{id:"summary",text}],checks=[{source:"summary",target,statement:text}];
    const scope={version:1,checks,subjects:[{target,sceneDigest:null}]};
    const basis={sources,screenChecks:scope,digest:basisDigest(sources,scope)};originalBasis??=basis.digest;
    const rows=[375,1280].map(width=>({route:target,width,name:"ready."+width,result:"changed",pictures:{head:"images/ready."+width+".head.png"}}));
    const report={headSha:sha,baseSha:base,runId:String(cap),artifact:captureName(sha,capAttempt),results:rows,errors:[],skipped:[],retainedHeadTargets:[target]};
    const j={schemaVersion:1,pr,head:sha,runId:run,captureRun:cap,previousRun:prev,heldBasis:originalBasis,basis,
      decision:{stop:true,reasons:[isOrigin?"mismatch":"basis-changed"]},toolsChanged:false,failure:null,dropped:[],noScene:[],
      statements:[{number:1,source:"summary",target,text}],screens:rows.map(({name,route,width,result})=>({name,route,width,result,
        verdict:isOrigin?"mismatch":"match",answers:[{number:1,verdict:isOrigin?"not_held":"held"}]}))};
    const common={repository:ref,head_repository:ref,status:"completed"};
    const c=set("/actions/runs/"+cap+"/attempts/"+capAttempt,{...common,id:cap,run_attempt:capAttempt,path:cw.path,workflow_id:cw.id,
      event:"pull_request",conclusion:"success",head_sha:sha,run_started_at:t(stamp),
      pull_requests:[{number:pr,head:{sha,repo:ref},base:{sha:base,ref:"dev",repo:ref}}]});
    const prior=captures.findIndex(x=>x.id===cap);if(prior>=0)captures.splice(prior,1);
    captures.push(c);set("/actions/runs/"+cap,c);
    const a=data(cap,run*100+1,captureName(sha,capAttempt),report,stamp+1);
    const receipt=makeReceipt({pull:p,result:{toolsChanged:false,previousUnread:false,unreadDocs:[]},capture:c,report,artifact:a,
      runId:run,runAttempt:1,judgment:j});
    const r=set("/actions/runs/"+run+"/attempts/1",{...common,id:run,run_attempt:1,path:jw.path,workflow_id:jw.id,event:"workflow_dispatch",
      head_branch:"dev",head_sha:base,conclusion:"failure",display_title:"screen judge #9 "+sha,updated_at:t(stamp+4),
      created_at:t(stamp+2),run_started_at:t(stamp+3)});
    judges.unshift(r);set("/actions/runs/"+run,r);
    data(run,run*100+2,receiptName(pr,sha,1),receipt,stamp+4);
    data(run,run*100+3,"screen-judge-"+pr+"-"+sha,j,stamp+4);
    if(!isOrigin){
      const h=makeHeldEvidence({repo,pull:p,capture:c,report,artifact:a,result:{toolsChanged:false,previousUnread:false,unreadDocs:[]},judgment:j,receipt});
      data(run,run*100+4,"screen-held-"+pr+"-"+sha+"-attempt-1",h,stamp+4);
    }
  };
  if(ordinary) add(300,250,1,head,null,true,1);
  else {add(100,90,1,origin,null,true,-10);add(300,250,1,head,100,false,1);}
  set("",{...ref,owner:{...ref.owner,type:"User"},default_branch:"main"});
  set("/branches/dev",{name:"dev",commit:{sha:base}});set("/branches/main",{name:"main",commit:{sha:base}});
  set("/pulls/9",pull);set("/pulls?state=open&base=dev&per_page=100&page=1",[pull]);
  set("/pulls/9/files?per_page=100&page=1",[{filename:"src/fsd/features/ready/ui/ready.tsx",status:"modified"}]);
  const bot={type:"Bot",id:SCREEN_APP_IDENTITY.botId,login:SCREEN_APP_IDENTITY.slug+"[bot]"};
  const put=(context,state,description,url)=>{
    statuses.unshift({id:++statusId,context,state,description,target_url:url,creator:bot,created_at:t(time)});
  };
  const pub={botId:bot.id,postRebaselineRecord:async r=>{const v=rebaselineStatus(r);put(REBASELINE_CONTEXT,v.state,v.description,v.url);},
    blockRebaseline:async(r,v)=>put(CONTEXT,v.state,v.description,rebaselineStatus(r).url),
    post:async(_head,v,url,_pr,_basis,recheck)=>{if(recheck)await recheck();put(CONTEXT,v.state,v.description,url);}};
  const port={get:async p=>{
    if(p.startsWith("/actions/workflows/screen-judge.yml/runs?"))return {total_count:judges.length,workflow_runs:judges};
    if(p.startsWith("/actions/workflows/screen-capture.yml/runs?")){const list=captures.filter(r=>r.head_sha===head);return {total_count:list.length,workflow_runs:list};}
    if(p.includes("/statuses?"))return statuses;
    if(!paths.has(p))throw Error("unknown synthetic REST resource "+p);return paths.get(p);
  },readArtifactJson:async a=>structuredClone(docs.get(a.id)),receipt:async n=>structuredClone(docs.get(n)),
    unedited:async c=>!c.lastEdited,rerunCapture:async n=>{assert.equal(n,250);requests++;}};
  return {set,port,pub,pull,statuses,docs,add,clock:()=>Date.parse(t(time)),time:n=>{time=n;},requests:()=>requests};
}
test("archived v1 original STOP and two independently verified scoped STOPs produce exactly one source-bound v2 result, not a v1 pass",async()=>{
  const x=fixture(), p=rebaselinePort(x.port,x.pub,{trustedBase:base,clock:x.clock});
  const plan=await planRebaseline(x.port,{pr,head,runId:300,attempt:1,checkout:base});
  const {fingerprint}=plan;
  assert.equal(plan.commandPrefix,"/stagekeeper intent-changed v2:"+fingerprint+" ");
  assert.equal(plan.fingerprint,(await inspectHeldChain({repo,pull:x.pull,runId:300,attempt:1,port:x.port})).fingerprint);
  const comment=x.set("/issues/comments/5",{id:5,user:{type:"User",id:ref.owner.id},created_at:t(7),updated_at:t(7),
    issue_url:"https://api.github.com/repos/"+repo+"/issues/9",body:"/stagekeeper intent-changed v2:"+fingerprint+" corrected claim is intentional"});
  const url="https://github.com/"+repo+"/actions/runs/450";
  await reconcile(x.port,x.pub,repo,url,()=>{},p);
  assert.equal(x.statuses.find(s=>s.context===CONTEXT).state,"failure");
  const request={pr,head,runId:300,attempt:1,fingerprint,commentId:5,controllerRun:350};
  comment.body="/stagekeeper intent-changed "+fingerprint+" previously seen";
  await assert.rejects(reserveRebaseline(p,request),/Owner authorization missing, stale, edited, revoked or expired/);
  assert.equal(x.requests(),0);
  comment.body=plan.commandPrefix+"corrected claim is intentional";
  await reserveRebaseline(p,request);
  assert.equal(x.requests(),1);assert.equal(x.statuses.filter(s=>s.context===CONTEXT)[0].state,"pending");
  await reconcile(x.port,x.pub,repo,url,()=>{},p);
  assert.equal(x.statuses.filter(s=>s.context===CONTEXT)[0].state,"pending");
  x.add(400,250,2,head,300,false,10);x.time(16);
  x.set("/actions/runs/450",{id:450,head_branch:"dev",head_sha:base,event:"workflow_dispatch",
    path:".github/workflows/screen-verdict-shadow.yml",status:"completed",conclusion:"success",repository:ref,head_repository:ref});
  assert.equal(await reconcile(x.port,x.pub,repo,url,()=>{},p),0);
  let published=x.statuses.find(s=>s.context===CONTEXT);
  assert.equal(published.state,"success");assert.match(published.description,/\[v2:/);
  const verify=()=>verifyPublishedRebaseline({port:x.port,pull:x.pull,botId:x.pub.botId,trustedBase:base});
  assert.equal((await verify()).judgeRun,400);
  const healthy=await x.port.get("/actions/runs/450");healthy.conclusion="cancelled";
  await assert.rejects(verify,/Untrusted v2 publication run/);
  const recovered=url.replace(/450$/,"451");x.set("/actions/runs/451",{...healthy,id:451,conclusion:"success"});
  assert.equal(await reconcile(x.port,x.pub,repo,recovered,()=>{},p),0);
  published=x.statuses.find(s=>s.context===CONTEXT);
  assert.equal(published.target_url,recovered);
  assert.equal((await verify()).judgeRun,400);
  const writes=x.statuses.length;
  assert.equal(await reconcile(x.port,x.pub,repo,recovered.replace(/451$/,"452"),()=>{},p),0);
  assert.equal(x.statuses.length,writes);
  assert.equal(x.docs.get(40002).verdict,"indeterminate");
  assert.equal(x.docs.get(40002).holdReason,"basis-changed");
  published.description="looks green";await assert.rejects(verify,/No current publisher verdict for this exact v2 proof/);
  comment.lastEdited=true;assert.notEqual(await reconcile(x.port,x.pub,repo,url,()=>{},p),0);
  assert.notEqual(x.statuses.find(s=>s.context===CONTEXT).state,"success");
  comment.lastEdited=false;
  const post=x.pub.post;
  x.pub.post=async(...args)=>{
    await post(...args);
    if(args[1].state==="success") comment.lastEdited=true;
  };
  assert.equal(await reconcile(x.port,x.pub,repo,recovered,()=>{},p),1);
  assert.equal(x.statuses.find(s=>s.context===CONTEXT).state,"error");
});

test("ordinary judge-wrong review survives migration only for authenticated same-basis mismatch; edit and deletion revoke it",async()=>{
  const x=fixture({ordinary:true}), comments=x.set("/issues/9/comments?per_page=100&page=1",[]);
  const view=async()=>(await observe(x.port,repo,x.pull)).value;
  const first=await view();assert.equal(first.state,"failure");assert.equal(first.command,"judge-wrong");assert.match(first.token,/^[0-9a-f]{64}$/);
  const c={id:21,user:{id:ref.owner.id,type:"User"},created_at:t(6),updated_at:t(6),body:"/stagekeeper judge-wrong "+first.token+" verified against the unchanged acceptance basis"};
  comments.push(c);assert.equal((await view()).state,"success");
  c.lastEdited=true;assert.equal((await view()).state,"failure");delete c.lastEdited;comments.pop();assert.equal((await view()).state,"failure");
  comments.push(c);const proof=x.docs.get(30003);proof.heldBasis="d".repeat(64);
  const legacy=x.docs.get(30002);legacy.judgment=digest(proof);
  assert.equal((await view()).state,"failure");assert.equal((await view()).token,undefined);
});
