import test from "node:test";
import assert from "node:assert/strict";
import { applicability, captureName, digest, evaluate, makeReceipt, ownerApproval, receiptName } from "./shadow-policy.mjs";
import { observe, reconcile } from "./shadow.mjs";
import { SCREEN_REPOSITORY } from "./status-publisher.mjs";

const repo = SCREEN_REPOSITORY, head = "a".repeat(40), base = "b".repeat(40), finished = "2026-01-01T01:00:00Z";
const botId = 123456;
const creator = { id: botId, type: "Bot", login: "screen-verdict[bot]" };
const file = { filename: "src/app/page.tsx", status: "modified" };
function sample() {
  const pull = { number: 7, base: { ref: "dev", sha: base, repo: { full_name: repo } }, head: { sha: head, repo: { full_name: repo } },
    state: "open", draft: false, changed_files: 1, body: "## Summary\n- Added a save button.", created_at: "2026-01-01T00:00:00Z" };
  const capture = { id: 100, run_attempt: 1, status: "completed", conclusion: "success", path: ".github/workflows/screen-capture.yml",
    event:"pull_request", head_sha:head, pull_requests:[{number:7,head:{sha:head},base:{ref:"dev"}}],
    repository:{full_name:repo},head_repository:{full_name:repo} };
  const judge = { id:200,run_attempt:1,status:"completed",conclusion:"success",head_sha:base,head_branch:"dev",
    path:".github/workflows/screen-judge.yml",event:"workflow_dispatch",display_title:"screen judge #7 " + head,updated_at:finished,
    repository:{full_name:repo},head_repository:{full_name:repo} };
  const ctx = {pull, capture, artifact:{id:555}, runId:200,runAttempt:1,result:{unreadDocs:[],previousUnread:false,toolsChanged:false},
    report:{baseSha:base,headSha:head,runId:"100",skipped:[],errors:[],results:[{name:"save",result:"added"}]},
    judgment:{captureRun:100,decision:{stop:false,reasons:[]},basis:{digest:"e".repeat(64)},noScene:[],failure:null,
      screens:[{name:"save",verdict:"match",answers:[{verdict:"held"}]}]}};
  return {ctx,a:{pull,capture,judge,scope:"target",collisions:1,repo,artifactId:555,receiptId:666,receipt:makeReceipt(ctx),ownerId:42,comments:[]}};
}
const state = a => evaluate(a).state;
test("only a complete file inventory can exempt a PR; both sides of a rename and explicit checks count",()=>{
  const {a:{pull}}=sample();
  for (const [files,s] of [[[file],"target"],[[{filename:"DOC.md",status:"renamed",previous_filename:"src/app/old.tsx"}],"target"],
    [[{filename:"DOC.md",status:"modified"}],"outside"],[[{filename:"DOC.md",status:"renamed"}],"unknown"],[[],"unknown"]])
    assert.equal(applicability(pull,files),s);
  assert.equal(applicability({...pull,body:"## Screen checks"},[{filename:"DOC.md",status:"modified"}]),"target");
  assert.equal(applicability({...pull,changed_files:2},[file,file]),"unknown");
  assert.equal(state({...sample().a,scope:"outside",capture:null,judge:null}),"success");
});
test("current actual verdict passes, a green job with no, unstable or incomplete evidence never does",()=>{
  const {a}=sample();assert.equal(state(a),"success");
  const cases=[c=>{c.report.results=[];},c=>{c.report=null;},c=>{c.report.skipped=true;},c=>{c.report.errors=[{reason:"timeout"}];},
    c=>{c.report.results[0].result="unstable";},c=>{c.report.skipped=[{file:"unresolved route"}];},
    c=>{c.report.baseSha=head;},c=>{c.report.runId="999";},c=>{c.result.toolsChanged=true;},
    c=>{c.judgment.screens=[];},c=>{c.judgment.screens[0].verdict="not-checked";},c=>{c.judgment.screens[0].verdict="incomplete";},
    c=>{c.judgment.screens[0].answers.push({verdict:"missing"});},c=>{c.judgment.noScene=[1];},c=>{c.judgment.failure="capture failed";}];
  for(const mutate of cases){const {ctx,a}=sample();mutate(ctx);a.receipt=makeReceipt(ctx);assert.equal(state(a),"failure");}
});
test("every receipt coordinate matters; old head/base/basis/run/attempt/immutable artifact fail closed",()=>{
  const cases=[a=>{a.receipt.pr=8;},a=>{a.pull.head.sha=base;},a=>{a.pull.body+="changed";},a=>{a.pull.base.sha=head;},
    a=>{a.capture.id++;},a=>{a.capture.run_attempt++;},a=>{a.judge.id++;},a=>{a.judge.run_attempt++;},a=>{a.artifactId++;},
    a=>{a.judge.head_sha=head;},a=>{a.judge.status="in_progress";},a=>{a.capture.status="queued";},a=>{a.artifactId=null;},
    a=>{a.receipt=null;},a=>{a.capture=null;},a=>{a.judge.conclusion="cancelled";},a=>{a.capture.conclusion="failure";},
    a=>{a.collisions=2;},a=>{a.pull.draft=true;},a=>{a.pull.state="closed";}];
  for(const mutate of cases){const {a}=sample();mutate(a);assert.notEqual(state(a),"success");}
});
function mismatch(){
  const {ctx,a}=sample();ctx.judgment.screens[0]={name:"save",verdict:"mismatch",answers:[{verdict:"not_held"}]};
  ctx.judgment.decision={stop:true,reasons:["mismatch"]};ctx.judgment.heldBasis=ctx.judgment.basis.digest;a.ordinaryDisposition="mismatch";a.receipt=makeReceipt(ctx);a.judge.conclusion="failure";return a;
}
function comment(token){return {id:905,body:"/stagekeeper judge-wrong "+token+" Seen in the screenshot.",user:{type:"User",id:42},unedited:true,
  created_at:"2026-01-01T02:00:00Z",updated_at:"2026-01-01T02:00:00Z"};}
test("only the unedited owner's post-verdict opt-in for this exact judgment counts, not an author's role or broad override",()=>{
  const a=mismatch(), value=evaluate(a);assert.equal(value.state,"failure");assert.match(value.token,/^[a-f0-9]{64}$/);
  const c=comment(value.token);a.comments=[c];assert.equal(evaluate(a).approval,905);assert.equal(state(a),"success");
  for(const change of [{...c,user:{type:"Bot",id:42}},{...c,user:{type:"User",id:55},author_association:"OWNER"},
    {...c,updated_at:finished},{...c,unedited:false},{...c,created_at:"2025-01-01",updated_at:"2025-01-01"},
    {...c,body:c.body+"\nextra"},{...c,body:"judge-wrong"},{...c,body:c.body.replace(value.token,"00")}]){
    assert.equal(ownerApproval([change],42,value.token,finished),null);
  }
  a.comments=[];assert.equal(state(a),"failure");a.comments=[c];a.receiptId++;assert.equal(state(a),"failure");
  a.receipt.verdict="indeterminate";assert.equal(evaluate(a).token,undefined);assert.equal(state(a),"failure");
});
function host(a=sample().a){
  let stored=[];const posted=[];const pulls=[a.pull],cs=[a.capture],js=[a.judge],files=[file];
  const caps=[{id:555,name:captureName(head,1),expired:false}],rs=[{id:666,name:receiptName(7,head,1),size_in_bytes:150,expired:false}];
  const list=(key,arr)=>({total_count:arr.length,[key]:arr});
  const port={get:async url=>{
    if(url==="/pulls/7")return structuredClone(a.pull);if(url.startsWith("/pulls?"))return pulls;
    if(url.startsWith("/pulls/7/files?"))return files;
    if(url.startsWith("/actions/workflows/screen-capture.yml/"))return list("workflow_runs",cs);
    if(url.startsWith("/actions/workflows/screen-judge.yml/"))return list("workflow_runs",js);
    if(/^\/actions\/runs\/10\d\/artifacts/.test(url))return list("artifacts",caps);
    if(/^\/actions\/runs\/20\d\/artifacts/.test(url))return list("artifacts",rs);
    if(url.startsWith("/commits/"))return stored;
    if(url==="")return {owner:{type:"User",id:42}};if(url.startsWith("/issues/7/comments?"))return a.comments;
    throw new Error("unexpected route");
  },receipt:async()=>a.receipt,unedited:async c=>c.unedited};
  const publisher = { botId, post:async(sha,v,url,pr)=>{
    assert.equal(pr,a.pull.number);
    assert.equal(sha,head);
    posted.push(v);stored.unshift({...v,context:"stagekeeper/screen-verdict",creator});
  }};
  return {a,port,publisher,posted,pulls,cs,js,caps,rs,files,stored};
}
test("real status reconciliation ignores duplicate events, recalculates latest run, invalidates retry and refuses incomplete lists",async()=>{
  const h=host();const run=()=>reconcile(h.port,h.publisher,repo,`https://github.com/${repo}/actions/runs/300`,()=>{});
  assert.equal(await run(),0);assert.equal(h.posted.at(-1).state,"success");await run();assert.equal(h.posted.length,1);
  h.cs.push({...h.a.capture,id:101,status:"in_progress"});await run();assert.equal(h.posted.at(-1).state,"pending");
  h.cs[1].status="completed";h.cs[1].run_attempt=2;await run();assert.equal(h.posted.at(-1).state,"failure");
  h.cs.pop();h.rs[0].expired=true;await run();assert.equal(h.posted.at(-1).state,"failure");
  h.files.length=0;await run();assert.match(h.posted.at(-1).description,/complete changed-file list/);
});
test("trusted workflow identity, PR association, present artifact and target SHA are independent of a display name",async()=>{
  for(const f of [h=>{h.cs[0].path=".github/workflows/lookalike.yml";},
    h=>{h.cs[0].pull_requests=[];},h=>{h.cs[0].head_repository={full_name:"someone/else"};},
    h=>{h.pulls.push({...h.a.pull,number:8});},h=>{h.caps[0].expired=true;},
    h=>{h.rs[0].name="receipt-for-another-attempt";}]){
    const h=host();f(h);assert.notEqual((await observe(h.port,repo,h.a.pull)).value.state,"success");
  }
  const untrusted=host();untrusted.js[0].event="push";
  await assert.rejects(observe(untrusted.port,repo,untrusted.a.pull),/Unverifiable screen judgment history for this head/);
});
test("an edit during reconciliation or a same-head rerun cannot publish the earlier success",async()=>{
  const h=host(),original=h.port.get;let reads=0;
  h.port.get=async url=>{if(url.startsWith("/actions/workflows/screen-capture.yml/")&&++reads===2)h.cs[0].run_attempt=2;return original(url);};
  await reconcile(h.port,h.publisher,repo,"url",()=>{});assert.notEqual(h.posted.at(-1).state,"success");
});
test("a newer differently cased foreign success cannot deduplicate against an older dedicated publisher status",async()=>{
  const h=host(), run=()=>reconcile(h.port,h.publisher,repo,"url",()=>{});
  assert.equal(await run(),0);
  h.stored.unshift({...h.stored[0],context:"Stagekeeper/Screen-Verdict",creator:{...creator,id:999}});
  assert.equal(await run(),1);
  assert.deepEqual(h.posted.map(s=>s.state),["success","error"]);
  assert.equal(await run(),0);
  assert.deepEqual(h.posted.map(s=>s.state),["success","error","success"]);
});
test("a mismatch can be reviewed then returned to failure when its comment is deleted, without crediting generic CI",async()=>{
  const a=mismatch(), c=comment(evaluate(a).token);a.comments=[c];
  assert.equal(evaluate(a).state,"success");c.unedited=false;assert.equal(evaluate(a).state,"failure");
  c.unedited=true;a.comments=[];assert.equal(evaluate(a).state,"failure");
});

function basisChanged(edit=()=>{}){
  const {ctx,a}=sample();ctx.judgment.decision={stop:true,reasons:["basis-changed"]};ctx.judgment.heldBasis="d".repeat(64);
  edit(ctx);a.receipt=makeReceipt(ctx);a.judge.conclusion="failure";return a;
}
const intentComment=(token,change={})=>({...comment(token),body:"/stagekeeper intent-changed "+token+" The new wording is right.",...change});
test("fresh marker and historical changed-basis v1 receipts cannot pass on an existing owner comment",()=>{
  for(const historical of [false,true]){
    const a=basisChanged();assert.equal(a.receipt.verdict,"indeterminate");assert.equal(a.receipt.holdReason,"basis-changed");
    if(historical){delete a.receipt.holdReason;a.receipt.verdict="basis-changed";}
    const oldToken=digest([repo,a.receiptId,a.receipt]);
    for(const c of [intentComment(oldToken),intentComment(oldToken,{unedited:false}),intentComment(oldToken,{user:{id:55,type:"User"}}),
      intentComment(oldToken,{created_at:"2025-01-01T00:00:00Z"}),comment(oldToken),intentComment("v2:"+oldToken)]){
      a.comments=[c];const v=evaluate(a);assert.equal(v.state,"failure");assert.equal(v.token,undefined);
      assert.match(v.description,/fresh verified screen rebaseline/);
    }
  }
});
test("old owner confirmation never carries over to another receipt, head, capture or description",()=>{
  for(const [change,expected] of [[a=>{a.receiptId++;},"failure"],[a=>{a.pull.head.sha=base;},"pending"],
    [a=>{a.capture.run_attempt++;},"pending"],[a=>{a.judge.run_attempt++;},"pending"],[a=>{a.pull.body+=" more";},"pending"]]){
    const a=basisChanged();a.comments=[intentComment(digest([repo,a.receiptId,a.receipt]))];assert.equal(state(a),"failure");
    change(a);assert.equal(state(a),expected);
  }
});
test("a changed basis offers no confirmation unless every judged screen matches with complete evidence",()=>{
  const cases=[c=>{c.judgment.screens[0].verdict="mismatch";},c=>{c.judgment.screens=[];},c=>{c.report.results=[];},
    c=>{c.judgment.screens.push({verdict:"not-checked",answers:[{verdict:"absent"}]});},c=>{c.judgment.noScene=[1];},
    c=>{c.judgment.failure="capture failed";},c=>{c.result.previousUnread=true;},c=>{c.result.toolsChanged=true;},
    c=>{c.judgment.decision.reasons=["mismatch","basis-changed"];},c=>{c.judgment.decision.stop=false;},
    c=>{c.judgment.heldBasis=null;},c=>{c.judgment.heldBasis=c.judgment.basis.digest;}];
  for(const edit of cases){const value=evaluate(basisChanged(edit));assert.equal(value.state,"failure",String(edit));assert.equal(value.token,undefined,String(edit));}
});
test("a mismatch cannot be confirmed as a change of intent",()=>{
  const a=mismatch(),value=evaluate(a);assert.equal(value.command,"judge-wrong");
  a.comments=[intentComment(value.token)];assert.equal(state(a),"failure");
});
test("reconciliation invalidates an already published v1 confirmed-intent success before a reservation",async()=>{
  const a=basisChanged();delete a.receipt.holdReason;a.receipt.verdict="basis-changed";
  const h=host(a),lines=[];h.a.comments.push(intentComment(digest([repo,a.receiptId,a.receipt])));
  await h.publisher.post(head,{state:"success",description:"Owner confirmed this exact change of intent"},"old",7);
  await reconcile(h.port,h.publisher,repo,"url",line=>lines.push(line));
  assert.equal(h.posted.at(-1).state,"failure");assert.match(h.posted.at(-1).description,/fresh verified screen rebaseline/);
  assert.ok(lines.every(l=>!l.includes("owner comment:")));h.a.comments.length=0;
  await reconcile(h.port,h.publisher,repo,"url");assert.equal(h.posted.at(-1).state,"failure");
});

test("a changed basis plus a newly visible mismatch cannot borrow the ordinary judge-wrong path",()=>{
  const a=basisChanged(ctx=>{ctx.judgment.decision.reasons=["mismatch"];ctx.judgment.screens[0]={verdict:"mismatch",answers:[{number:1,verdict:"not_held"}]};});
  assert.equal(a.receipt.verdict,"indeterminate");assert.equal(a.receipt.holdReason,"basis-changed");
  a.comments=[comment(digest([repo,a.receiptId,a.receipt]))];assert.equal(state(a),"failure");assert.equal(evaluate(a).token,undefined);
});
test("a never-judged docs-only head is exempt but removing declared screen scope from a stopped head cannot free it",async()=>{
  const h=host(basisChanged());h.files[0]={filename:"docs/example.md",status:"modified"};
  const blocked=await observe(h.port,repo,h.a.pull);assert.equal(blocked.value.state,"failure");assert.match(blocked.value.description,/lost its screen scope/);
  h.js[0].run_attempt=0;
  await assert.rejects(observe(h.port,repo,h.a.pull),/Unverifiable screen judgment history for this head/);
  h.js.length=0;assert.equal((await observe(h.port,repo,h.a.pull)).value.state,"success");
});

test("missing titles and duplicate unrelated judge IDs across pages cannot exempt a docs-only commit",async()=>{
  const first=Array.from({length:100},(_,i)=>({id:i+1000,display_title:"other valid run "+i}));
  for(const last of [{id:1200},{id:1200,display_title:"   "},first[0]]){
    const h=host();h.files[0]={filename:"README.md",status:"modified"};const get=h.port.get;
    h.port.get=async url=>url.includes("/screen-judge.yml/runs?")?{total_count:101,workflow_runs:url.endsWith("page=1")?first:[last]}:get(url);
    await assert.rejects(observe(h.port,repo,h.a.pull),/Unverifiable screen judgment history for this head/);
  }
});
