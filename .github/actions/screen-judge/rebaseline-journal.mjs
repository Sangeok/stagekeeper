import { REBASELINE_CONTEXT, requireBotId, trustedStatus } from "./status-publisher.mjs";

export { REBASELINE_CONTEXT };
const REPO = "Sangeok/stagekeeper";
const id = n => Number.isSafeInteger(n) && n > 0;
const hash = s => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const oid = s => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);

export function rebaselineStatus(r) {
  if (r?.version !== 2 || !["reserved","dispatched","consumed"].includes(r.phase) ||
      ![r.pr,r.runId,r.attempt,r.controllerRun,r.commentId].every(id) || !hash(r.fingerprint) || !oid(r.head))
    throw new Error("Invalid rebaseline reservation");
  const url = new URL("https://github.com/" + REPO + "/actions/runs/" + r.controllerRun);
  const q = new URLSearchParams({v:"2",p:r.pr,j:r.runId,t:r.attempt,c:r.commentId});
  if (r.phase === "consumed") {
    if (!id(r.freshRun) || r.freshRun <= r.runId || r.freshAttempt !== 1 || !hash(r.snapshot)) throw new Error("Invalid rebaseline receipt");
    q.set("f",String(r.freshRun)); q.set("a","1"); q.set("s",r.snapshot);
  } else if (r.freshRun !== undefined || r.freshAttempt !== undefined || r.snapshot !== undefined) throw new Error("Unexpected fresh proof");
  url.search = q;
  if (url.href.length > 255) throw new Error("Rebaseline journal exceeds the status metadata bound");
  return {url:url.href,state:r.phase === "consumed" ? "success" : "pending",description:"Rebaseline " + r.phase + " " + r.fingerprint};
}

function decode(status,head,botId) {
  if (!trustedStatus(status,botId) || status.context !== REBASELINE_CONTEXT || typeof status.description !== "string")
    throw new Error("Untrusted rebaseline journal");
  const m = /^Rebaseline (reserved|dispatched|consumed) ([a-f0-9]{64})$/.exec(status.description);
  if (!m || typeof status.target_url !== "string" || status.target_url.length > 255) throw new Error("Invalid rebaseline journal");
  const url = new URL(status.target_url), q=url.searchParams;
  const r={version:2,phase:m[1],pr:Number(q.get("p")),head,runId:Number(q.get("j")),attempt:Number(q.get("t")),
    fingerprint:m[2],controllerRun:Number(url.pathname.split("/").at(-1)),commentId:Number(q.get("c"))};
  if (r.phase==="consumed") Object.assign(r,{freshRun:Number(q.get("f")),freshAttempt:Number(q.get("a")),snapshot:q.get("s")});
  const expected = rebaselineStatus(r);
  if (expected.url !== status.target_url || expected.description !== status.description || expected.state !== status.state)
    throw new Error("Rebaseline record was modified");
  return r;
}

export async function readRebaselineHistory(port,head,botId) {
  requireBotId(botId);
  if (!oid(head)) throw new Error("Invalid journal commit");
  const records = [];
  for (let page=1;page<=12;page++) {
    const items=await port.get("/commits/"+head+"/statuses?per_page=100&page="+page);
    if (!Array.isArray(items) || items.length>100 || items.some(s => typeof s?.context !== "string")) throw new Error("Incomplete journal");
    for (const s of items) if (s.context.toLowerCase() === REBASELINE_CONTEXT) {
      if (!id(s.id) || records.length && records.at(-1).id <= s.id || records.length>=3) throw new Error("Replayed or ambiguous rebaseline history");
      const time=Date.parse(s.created_at);
      if(!Number.isFinite(time)) throw new Error("Missing journal creation time");
      records.push({id:s.id,time,value:decode(s,head,botId)});
    }
    if (items.length<100) {
      records.reverse();
      const first=records[0]?.value;
      for (const [i,{value}] of records.entries()) {
        if (i && records[i-1].time > records[i].time || value.phase !== ["reserved","dispatched","consumed"][i] ||
            ["pr","head","runId","attempt","fingerprint","controllerRun","commentId"].some(k=>value[k]!==first[k]))
          throw new Error("Invalid rebaseline history");
      }
      return records;
    }
  }
  throw new Error("Truncated rebaseline history");
}

export async function readRebaselineJournal(port,head,botId) {
  return (await readRebaselineHistory(port,head,botId)).at(-1)?.value ?? null;
}
