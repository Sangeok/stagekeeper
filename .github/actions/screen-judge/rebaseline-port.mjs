import { SCREEN_APP_IDENTITY } from "./installation-token.mjs";
import { observeRebaseline } from "./rebaseline-controller.mjs";
import { basisKey, digest } from "./shadow-policy.mjs";
import { readScreenStatuses, confirmedVerdict, currentVerdict, readRerunIntent } from "./rerun-intent.mjs";
import { readRebaselineHistory, readRebaselineJournal, rebaselineStatus } from "./rebaseline-journal.mjs";

const repo = "Sangeok/stagekeeper";
const repoId = 1350406315;
const id = n => Number.isSafeInteger(n) && n > 0;
const sameRepo = r => r?.id===repoId && r.full_name===repo && r.owner?.id===103489700;
const blocking = r => ({state:"pending",description:"Fresh screen verification required ["+r.fingerprint.slice(0,12)+"]"});
export { blocking as blockingRebaseline };

async function list(port,path,key) {
  const all=[];
  for(let n=1;n<=10;n++){
    const response=await port.get(path+(path.includes("?")?"&":"?")+"per_page=100&page="+n);
    const batch=key?response?.[key]:response;
    if(!Array.isArray(batch)||batch.length>100) throw new Error("Invalid rebaseline evidence listing");
    all.push(...batch);
    if(batch.length<100){
      if(key&&response.total_count!==all.length) throw new Error("Incomplete rebaseline evidence listing");
      return all;
    }
  }
  throw new Error("Truncated rebaseline evidence listing");
}
const latest = all => all.reduce((a,b)=>!a||b.id>a.id?b:a,null);

async function completedPublication(port,trustedBase,targetUrl) {
  const url=typeof targetUrl==="string"?URL.parse(targetUrl):null, runId=Number(url?.pathname.split("/").at(-1));
  if(!id(runId)||targetUrl!=="https://github.com/"+repo+"/actions/runs/"+runId) return false;
  const r=await port.get("/actions/runs/"+runId);
  return r?.id===runId && sameRepo(r.repository) && sameRepo(r.head_repository) && r.head_sha===trustedBase &&
    r.path===".github/workflows/screen-verdict-shadow.yml" && r.status==="completed" && r.conclusion==="success" &&
    (r.head_branch==="dev" && ["workflow_dispatch","push"].includes(r.event) ||
     r.head_branch==="main" && ["workflow_run","issue_comment"].includes(r.event));
}

export function rebaselinePort(port,publisher,{trustedBase,clock=Date.now,inspector}={}) {
  const statuses = head=>readScreenStatuses(port,head);
  const cache=new Map();
  const source={get:path=>port.get(path),readArtifactJson:async(a,filename)=>{
    if(port.readArtifactJson) return port.readArtifactJson(a,filename);
    const key=JSON.stringify([a.id,a.digest,a.size_in_bytes,filename]);
    if(cache.has(key)) return JSON.parse(cache.get(key));
    const read=(await import("./held-chain.mjs")).readHeldArtifactJson;
    const result=read(repo,a,filename), encoded=JSON.stringify(result);
    if(encoded.length<=1000000){
      if(cache.size>=16) cache.delete(cache.keys().next().value);
      cache.set(key,encoded);
    }
    return result;
  }};
  return {
    now:clock,
    completedPublication:url=>completedPublication(port,trustedBase,url),
    pull:pr=>port.get("/pulls/"+pr),
    async requireTrustedRollout(p) {
      const repository=await port.get("");
      if(!sameRepo(repository) || repository.default_branch!=="main") throw new Error("Invalid source repository or default branch");
      const main=await port.get("/branches/main");
      const dev=await port.get("/branches/dev");
      if(main?.name!=="main" || dev?.name!=="dev" || main.commit?.sha!==p.base.sha || dev.commit?.sha!==p.base.sha ||
        trustedBase!==p.base.sha) throw new Error("Rebaseline needs the identical trusted dev and main release with the v2 consumer");
      const held=readRerunIntent(await statuses(p.head.sha),repo,publisher.botId);
      if(held&&held.phase!=="released") throw new Error("Another controlled screen operation is active");
    },
    collisions:async head=>(await list(port,"/pulls?state=open&base=dev")).filter(p=>p.head?.sha===head).length,
    async inspect(p,runId,attempt,laterJudge) {
      const inspect=inspector??(await import("./held-chain.mjs")).inspectHeldChain;
      return inspect({repo,pull:p,runId,attempt,port:source,...(laterJudge?{laterJudge}:{})});
    },
    async latestCapture(p) {
      const runs=await list(port,"/actions/workflows/screen-capture.yml/runs?event=pull_request&head_sha="+p.head.sha,"workflow_runs");
      return latest(runs.filter(r=>r.event==="pull_request" && r.head_sha===p.head.sha &&
        (!r.pull_requests?.length || r.pull_requests.some(a=>a.number===p.number))));
    },
    async latestJudge(p) {
      const runs=await list(port,"/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&created="+
        encodeURIComponent(">="+p.created_at),"workflow_runs");
      const j=latest(runs.filter(r=>r.display_title==="screen judge #"+p.number+" "+p.head.sha));
      if(!j||!sameRepo(j.repository)||!sameRepo(j.head_repository)||j.path!==".github/workflows/screen-judge.yml"||
        j.head_branch!=="dev"||j.head_sha!==p.base.sha||j.event!=="workflow_dispatch"||!id(j.id)||
        j.status!=="completed"||j.conclusion!=="failure") return null;
      return {runId:j.id,attempt:j.run_attempt};
    },
    async ownerComment(commentId) {
      if(!id(commentId)) throw new Error("Invalid owner comment");
      const c=await port.get("/issues/comments/"+commentId);
      return {...c,unedited:await port.unedited(c)};
    },
    async judgeFinished(run,attempt) {
      if(!id(run)||!id(attempt)) throw new Error("Invalid judge identity");
      const r=await port.get("/actions/runs/"+run+"/attempts/"+attempt);
      if(r?.id!==run||r.run_attempt!==attempt||r.status!=="completed"||!sameRepo(r.repository)||r.conclusion!=="failure"||
        r.path!==".github/workflows/screen-judge.yml"||r.event!=="workflow_dispatch"||r.head_branch!=="dev")
        throw new Error("Unverifiable judge completion");
      return r.updated_at;
    },
    async timeline(p,record,fresh) {
      const history=await readRebaselineHistory(port,p.head.sha,publisher.botId);
      if(history.length<2 || digest(history.at(-1).value)!==digest(record)) throw new Error("Incomplete dispatch journal");
      const capture=await port.get("/actions/runs/"+fresh.captureRun+"/attempts/"+fresh.captureAttempt);
      const artifact=await port.get("/actions/artifacts/"+fresh.captureArtifact);
      const judge=await port.get("/actions/runs/"+fresh.runId+"/attempts/"+fresh.attempt);
      if(capture.id!==fresh.captureRun||capture.run_attempt!==fresh.captureAttempt||!sameRepo(capture.repository)||
        artifact.id!==fresh.captureArtifact||artifact.digest!==fresh.captureArchiveDigest||artifact.workflow_run?.id!==fresh.captureRun||
        artifact.expired!==false||judge.id!==fresh.runId||judge.run_attempt!==1||!sameRepo(judge.repository)||
        judge.head_sha!==p.base.sha) throw new Error("Fresh capture/judge timeline identity differs");
      return {reserved:history[0].time,dispatched:history[1].time,captureStart:Date.parse(capture.run_started_at),
        captured:Date.parse(artifact.created_at),judgeCreated:Date.parse(judge.created_at),judgeStart:Date.parse(judge.run_started_at)};
    },
    journal:head=>readRebaselineJournal(port,head,publisher.botId),
    reserve:r=>publisher.postRebaselineRecord(r),
    block:r=>publisher.blockRebaseline(r,blocking(r)),
    blocked:async r=>confirmedVerdict(await statuses(r.head),publisher.botId,blocking(r),rebaselineStatus(r).url),
    rerunCapture:run=>port.rerunCapture(run),
    confirmDispatch:r=>publisher.postRebaselineRecord(r),
    consume:r=>publisher.postRebaselineRecord(r),
  };
}

export async function verifyPublishedRebaseline({port,pull,botId,trustedBase}) {
  if(botId!==SCREEN_APP_IDENTITY.botId || !pull?.head?.sha || !pull?.base?.sha || trustedBase!==pull.base.sha)
    throw new Error("Trusted checkout and exact dedicated publisher identity required");
  const p=rebaselinePort(port,{botId},{trustedBase}), head=pull.head.sha;
  const read=async()=>{
    const record=await p.journal(head);
    if(record?.phase!=="consumed" || record.pr!==pull.number) throw new Error("No exact consumed rebaseline");
    const latest=await p.latestJudge(pull);
    const proved=await observeRebaseline(p,record,latest);
    if(digest(record)!==digest(proved) || basisKey(await p.pull(pull.number))!==basisKey(pull))
      throw new Error("Published and independently reconstructed proofs differ");
    const publicVerdict=currentVerdict(await readScreenStatuses(port,head),botId);
    if(publicVerdict?.state!=="success" || typeof publicVerdict.description!=="string" ||
       !new RegExp("^Fresh independently matched screen evidence \\[v2:"+proved.snapshot+"\\] \\[[0-9a-f]{12}\\]$").test(publicVerdict.description))
      throw new Error("No current publisher verdict for this exact v2 proof");
    if(!await completedPublication(port,trustedBase,publicVerdict.target_url)) throw new Error("Untrusted v2 publication run");
    return {state:"success",receipt:proved.snapshot,judgeRun:proved.freshRun,judgeAttempt:proved.freshAttempt,
      publication:publicVerdict.id};
  };
  const a=await read(), b=await read();
  if(digest(a)!==digest(b)) throw new Error("Current v2 proof changed");
  return a;
}
