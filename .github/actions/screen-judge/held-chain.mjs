import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeHeldEvidence } from "./held-evidence.mjs";
import { basisDigest } from "./verdict.mjs";
import { basisKey, captureName, digest, receiptName } from "./shadow-policy.mjs";
import { SCREEN_REPOSITORY, workerEnvironment } from "./status-publisher.mjs";

const positive = n => Number.isSafeInteger(n) && n > 0;
const oid = s => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
const hash = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const archive = s => typeof s === "string" && /^sha256:[a-f0-9]{64}$/.test(s);
const sameRepo = (r,name,id) => r?.full_name === name && r.id === id;
const judgePath = ".github/workflows/screen-judge.yml", capPath = ".github/workflows/screen-capture.yml";
function need(value,why) { if (!value) throw new Error("Held screen evidence: " + why); }

export function readHeldArtifactJson(repo,a,member,{execute=execFileSync,env=process.env}={}) {
  const isCapture = member==="report.json";
  const max = isCapture ? 32_000_000 : 4_000_000;
  need(repo===SCREEN_REPOSITORY && positive(a?.id) && positive(a.size_in_bytes) && a.size_in_bytes <= max &&
    archive(a.digest) && ["receipt.json","judge.json","held-evidence.json","report.json"].includes(member),"invalid artifact");
  const clean=workerEnvironment(env), dir=mkdtempSync(join(tmpdir(),"screen-held-"));
  try {
    const bytes=execute("gh",["api","repos/"+repo+"/actions/artifacts/"+a.id+"/zip"],
      {encoding:"buffer",env:clean,maxBuffer:max,timeout:25000,stdio:["ignore","pipe","pipe"]});
    need(bytes.length===a.size_in_bytes && "sha256:"+createHash("sha256").update(bytes).digest("hex")===a.digest,"archive digest mismatch");
    const file=join(dir,"evidence.zip"); writeFileSync(file,bytes);
    const opts={encoding:"utf8",env:{PATH:clean.PATH},maxBuffer:8_000_000,timeout:5000,stdio:["ignore","pipe","pipe"]};
    const names=execute("unzip",["-Z1",file],{...opts,maxBuffer:1_000_000}).trimEnd().split(/\r?\n/);
    need(names.length<=8192 && names.filter(n=>n===member).length===1 && (isCapture||names.length===1),"ambiguous artifact member");
    // No other member is extracted, and uncompressed output is bounded independently.
    return JSON.parse(execute("unzip",["-p",file,member],opts));
  } finally {rmSync(dir,{recursive:true,force:true});}
}

async function list(port,path,key,limit) {
  const rows=[]; const sep=path.includes("?")?"&":"?";
  for (let p=1;p<=limit;p++) {
    const r=await port.get(path+sep+"per_page=100&page="+p), batch=r?.[key];
    need(Array.isArray(batch)&&batch.length<=100 && Number.isSafeInteger(r.total_count),"incomplete GitHub list");
    rows.push(...batch);
    if(batch.length<100){need(r.total_count===rows.length&&new Set(rows.map(x=>x?.id)).size===rows.length,"ambiguous GitHub list");return rows;}
  }
  throw new Error("Held screen evidence: listing bound reached");
}
function one(items,name,run) {
  const matches=items.filter(a=>a?.name===name);
  need(matches.length===1,"missing or ambiguous "+name);
  const a=matches[0]; need(a.expired===false && positive(a.id) && positive(a.size_in_bytes) && archive(a.digest) &&
    (!a.workflow_run || a.workflow_run.id===run),"expired or invalid "+name);
  return a;
}
const attemptPath=(id,n)=>"/actions/runs/"+id+"/attempts/"+n;
const artifacts=(port,id)=>list(port,"/actions/runs/"+id+"/artifacts","artifacts",3);

export async function inspectHeldChain({repo,pull,runId,attempt,port,laterJudge=null}) {
  const pr=pull?.number, id=pull?.base?.repo?.id;
  const currentPull=p=>p?.number===pr && p.state==="open"&&!p.draft&&p.base?.ref==="dev"&&
    sameRepo(p.base.repo,repo,id)&&sameRepo(p.head?.repo,repo,id)&&oid(p.base.sha)&&oid(p.head.sha)&&basisKey(p)===basisKey(pull);
  need(repo===SCREEN_REPOSITORY && id===1350406315 && positive(pr) && currentPull(pull) && positive(runId) && positive(attempt) &&
    Number.isFinite(Date.parse(pull.created_at)) && (!laterJudge || (positive(laterJudge.runId)&&laterJudge.runId>runId&&positive(laterJudge.attempt))),"invalid target");
  const judgeW=await port.get("/actions/workflows/screen-judge.yml"), capW=await port.get("/actions/workflows/screen-capture.yml");
  need(judgeW.path===judgePath && capW.path===capPath && positive(judgeW.id)&&positive(capW.id),"untrusted workflow");
  const read=port.readArtifactJson?.bind(port) ?? ((a,f)=>readHeldArtifactJson(repo,a,f));
  const prefix="screen judge #"+pr+" ";
  const getRuns=async()=>{
    const runs=await list(port,"/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&created="+encodeURIComponent(">="+pull.created_at),"workflow_runs",20);
    need(runs.every(r=>positive(r?.id) && typeof r.display_title==="string" && r.display_title.trim()),"unreadable judge history");
    return runs.filter(r=>r.display_title.startsWith(prefix)).sort((a,b)=>b.id-a.id);
  };
  const ordered=await getRuns(), start=laterJudge ? 1 : 0;
  if(laterJudge)need(ordered[0]?.id===laterJudge.runId&&ordered[0].run_attempt===laterJudge.attempt&&ordered[0].display_title===prefix+pull.head.sha,"new judge identity changed");
  need(ordered[start]?.id===runId&&ordered[start].run_attempt===attempt,"not the latest expected STOP");
  const lineage=[]; let expected=runId,held,current,origin,finished=false;
  for(let i=start;i<ordered.length&&i<start+24;i++){
    const listed=ordered[i], n=listed.run_attempt, run=listed.id;
    need(run===expected && positive(n) && (i===start || n===1),"gap or ambiguous prior judge attempt");
    const actual=await port.get(attemptPath(run,n)), sha=listed.display_title.slice(prefix.length);
    need(oid(sha)&&actual.id===run && actual.run_attempt===n && actual.path===judgePath && actual.workflow_id===judgeW.id &&
      actual.event==="workflow_dispatch" && actual.head_branch==="dev" && actual.display_title===listed.display_title &&
      actual.status==="completed" && ["success","failure"].includes(actual.conclusion) && sameRepo(actual.repository,repo,id) &&
      sameRepo(actual.head_repository,repo,id),"untrusted judge run");
    const files=await artifacts(port,run);
    const ra=one(files,receiptName(pr,sha,n),run), r=await read(ra,"receipt.json");
    need(r?.version===1&&r.pr===pr&&r.head===sha&&oid(r.base)&&r.base===actual.head_sha&&hash(r.basis)&&hash(r.judgment)&&
      r.judgeRun===run&&r.judgeAttempt===n&&positive(r.captureRun)&&positive(r.captureAttempt)&&positive(r.captureArtifact),"wrong judge receipt");
    const heldName="screen-held-"+pr+"-"+sha+"-attempt-"+n;
    const snapshot=files.some(a=>a.name===heldName), ja=one(files,snapshot?heldName:"screen-judge-"+pr+"-"+sha,run);
    const data=await read(ja,snapshot?"held-evidence.json":"judge.json"), j=snapshot?data?.judgment:data;
    need(j?.schemaVersion===1 && j.pr===pr&&j.head===sha&&j.runId===run&&j.captureRun===r.captureRun && digest(j)===r.judgment &&
      Array.isArray(j.basis?.sources)&&j.basis.sources.every(s=>s&&typeof s.text==="string"&&typeof s.id==="string")&&
      j.basis.digest===basisDigest(j.basis.sources,j.basis.screenChecks)&&hash(j.basis.digest)&&
      (j.previousRun===null || positive(j.previousRun)&&j.previousRun<run),"wrong historical judgment");
    if(snapshot)need(data.kind==="held-screen-evidence"&&data.version===1&&sameRepo({full_name:data.repository?.name,id:data.repository?.id},repo,id)&&
      digest(data.receipt)===digest(r),"snapshot record mismatch");
    if(origin && j.heldBasis===null){need(j.decision?.stop===false&&Array.isArray(j.decision.reasons)&&!j.decision.reasons.length&&r.verdict==="match"&&actual.conclusion==="success","previous hold was not cleared by a normal result");finished=true;break;}
    need(actual.conclusion==="failure"&&j.decision?.stop===true&&hash(j.heldBasis)&&Array.isArray(j.decision.reasons)&&
      j.decision.reasons.length>0&&(["mismatch","indeterminate"].includes(r.verdict)||
      r.verdict==="basis-changed" && !snapshot && j.decision.reasons.length===1 && j.decision.reasons[0]==="basis-changed" && j.heldBasis!==j.basis.digest),"broken or non-held predecessor");
    if(i===start){held=j.heldBasis;need(sha===pull.head.sha&&r.base===pull.base.sha&&r.basis===basisKey(pull)&&snapshot,"current exact scoped STOP required");}
    need(j.heldBasis===held,"held origin changed");
    const c=await port.get(attemptPath(r.captureRun,r.captureAttempt));
    need(c.id===r.captureRun&&c.run_attempt===r.captureAttempt&&c.path===capPath&&c.workflow_id===capW.id&&c.head_sha===sha&&
      c.event==="pull_request"&&c.status==="completed"&&c.conclusion==="success"&&sameRepo(c.repository,repo,id)&&sameRepo(c.head_repository,repo,id)&&
      Array.isArray(c.pull_requests)&&c.pull_requests.filter(p=>p.number===pr&&p.base?.ref==="dev"&&p.head?.repo?.id===id&&p.base.repo?.id===id&&
        (i!==start || p.head.sha===sha&&p.base.sha===r.base)).length===1,
      "wrong capture attempt or PR association");
    const ca=one(await artifacts(port,c.id),captureName(sha,r.captureAttempt),c.id);
    need(ca.id===r.captureArtifact,"wrong capture artifact");
    // GitHub updates nested PR refs on historic run records. Check the original capture, not today's PR head/base.
    const report=await read(ca,"report.json");
    need(report?.headSha===sha&&report.baseSha===r.base&&report.artifact===ca.name&&String(report.runId)===String(c.id),"wrong historical capture report");
    const entry={runId:run,attempt:n,head:sha,base:r.base,heldBasis:j.heldBasis,currentBasis:j.basis.digest,basisKey:r.basis,
      judgeDigest:r.judgment,receiptArtifact:ra.id,receiptArchiveDigest:ra.digest,judgmentArtifact:ja.id,judgmentArchiveDigest:ja.digest,
      captureRun:c.id,captureAttempt:c.run_attempt,captureArtifact:ca.id,captureArchiveDigest:ca.digest};
    if(i===start){
      need(data.report&&hash(data.reportDigest)&&data.reportDigest===digest(data.report)&&data.reportDigest===digest(report)&&data.signals,"missing captured matrix");
      const checked=makeHeldEvidence({repo,pull,report,artifact:ca,capture:c,judgment:j,receipt:r,result:data.signals});
      need(checked?.coverage==="all-scoped-assertions-observed"&&data.coverage===checked.coverage,"not all assertions observed");
      current={...entry,coverage:checked.coverage,bodyDigest:digest(pull.body??"")};
    }
    lineage.push(entry); expected=j.previousRun;
    const initial=j.heldBasis===j.basis.digest && j.decision.reasons.every(v=>v==="mismatch"||v==="no-scene")&&!j.failure;
    // A later repeated mismatch on the same basis is not automatically the origin.
    origin=initial ? entry : undefined;
    if(expected===null){need(i+1===ordered.length,"history starts after an unexamined judge");finished=true;break;}
  }
  need(finished&&current&&origin&&current.runId!==origin.runId,"original STOP cannot be established");
  need(currentPull(await port.get("/pulls/"+pr)),"pull request changed");
  const shape=rows=>rows.map(r=>[r.id,r.run_attempt,r.display_title,r.status,r.conclusion]);
  need(digest(shape(await getRuns()))===digest(shape(ordered)),"judgment history changed");
  return {repository:{name:repo,id},pr,current,original:origin,lineage,
    fingerprint:digest([1,repo,id,pr,current,origin,lineage])};
}
