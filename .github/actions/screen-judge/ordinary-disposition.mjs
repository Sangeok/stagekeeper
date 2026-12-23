import { basisKey, captureName, digest, receiptName } from "./shadow-policy.mjs";
import { basisDigest, screenVerdict } from "./verdict.mjs";
import { readHeldArtifactJson } from "./held-chain.mjs";

const REPO = "Sangeok/stagekeeper";
const id = n => Number.isSafeInteger(n) && n > 0;
const oid = s => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
const hash = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const sameRepo = r => r?.id === 1350406315 && r.full_name === REPO;
const need = b => { if (!b) throw new Error("Ordinary screen evidence unavailable"); };
const prOpen = p => p?.state === "open" && p.draft === false && id(p.number) && p.base?.ref === "dev" &&
  oid(p.head?.sha) && oid(p.base?.sha) && sameRepo(p.base.repo) && sameRepo(p.head.repo);
const path = w => ".github/workflows/" + w + ".yml";

function ordinaryKind({ pull, judge, receipt: r, judgment: j }) {
  if (!prOpen(pull) || !id(judge?.id) || !id(judge.run_attempt) || judge.status !== "completed" ||
    r?.version !== 1 || r.pr !== pull.number || r.base !== pull.base.sha || r.head !== pull.head.sha || r.basis !== basisKey(pull) ||
    judge.head_sha !== r.base || r.judgeRun !== judge.id || r.judgeAttempt !== judge.run_attempt ||
    !id(r.captureRun) || !id(r.captureAttempt) || !id(r.captureArtifact) || !hash(r.judgment) || r.judgment !== digest(j) || Object.hasOwn(r,"holdReason") ||
    j?.schemaVersion !== 1 || j.pr !== r.pr || j.head !== r.head || j.runId !== judge.id || j.captureRun !== r.captureRun ||
    !Array.isArray(j.basis?.sources) || !hash(j.basis.digest) || j.basis.digest !== basisDigest(j.basis.sources,j.basis.screenChecks) ||
    j.toolsChanged !== false || j.failure !== null || !Array.isArray(j.noScene) || !Array.isArray(j.screens) ||
    j.previousRun !== null && !(id(j.previousRun) && j.previousRun < j.runId) || !Array.isArray(j.decision?.reasons)) return "blocked";
  const reasons = j.decision.reasons;
  if (reasons.includes("basis-changed") || j.heldBasis !== null && j.heldBasis !== j.basis.digest) return "blocked";
  if (r.verdict === "match" && judge.conclusion === "success" && j.decision.stop === false && !reasons.length &&
    !j.noScene.length && j.heldBasis === null && j.screens.length && j.screens.every(s => s.verdict === "match" &&
      Array.isArray(s.answers) && screenVerdict(s.answers) === "match")) return "match";
  if (judge.conclusion !== "failure" || j.decision.stop !== true || j.heldBasis !== j.basis.digest || reasons.length !== 1) return "blocked";
  if (r.verdict === "mismatch" && reasons[0] === "mismatch" && !j.noScene.length &&
    j.screens.some(s => s.verdict === "mismatch" && Array.isArray(s.answers) && screenVerdict(s.answers) === "mismatch")) return "mismatch";
  if (r.verdict === "indeterminate" && reasons[0] === "no-scene" && j.noScene.length && j.noScene.every(id) &&
    !j.screens.some(s => s.verdict === "mismatch")) return "no-scene";
  return "blocked";
}

export function classifyOrdinaryStop(args) {
  try { return ordinaryKind(args); } catch { return "blocked"; }
}

async function listed(port, suffix, key) {
  const all = [], seen = new Set(); let count;
  for (let page = 1; page <= 10; page++) {
    const r = await port.get(suffix + (suffix.includes("?") ? "&" : "?") + "per_page=100&page=" + page);
    need(Number.isSafeInteger(r?.total_count) && r.total_count >= 0 && (count === undefined || r.total_count === count));
    count = r.total_count;
    const rows = r[key]; need(Array.isArray(rows) && rows.length <= 100);
    for (const row of rows) { need(id(row?.id) && !seen.has(row.id)); seen.add(row.id); }
    all.push(...rows);
    if (rows.length < 100) { need(all.length === count); return all; }
  }
  throw new Error("Ordinary evidence listing incomplete");
}

function uniqueArtifact(items, name, run) {
  const matches = items.filter(a => a.name === name);
  need(matches.length === 1); const a = matches[0];
  need(a.expired === false && id(a.size_in_bytes) && /^sha256:[a-f0-9]{64}$/.test(a.digest) && (!a.workflow_run || a.workflow_run.id === run));
  return a;
}

// Select artifacts from the trusted judge attempt. A PR comment, status description, stale
// v1 receipt, foreign producer, or generic failure can never establish an ordinary override.
export async function readOrdinaryDisposition({ port, repo, pull, judge, receipt: observedReceipt, receiptId }) {
  need(repo === REPO && prOpen(pull) && id(judge?.id) && id(judge.run_attempt));
  const pr = pull.number, head = pull.head.sha, base = pull.base.sha, runId = judge.id;
  const jw = await port.get("/actions/workflows/screen-judge.yml"), cw = await port.get("/actions/workflows/screen-capture.yml");
  need(jw?.path === path("screen-judge") && cw?.path === path("screen-capture") && id(jw.id) && id(cw.id));
  const checkJudge = j => j?.id === runId && j.run_attempt === judge.run_attempt && j.workflow_id === jw.id &&
    j.path === jw.path && j.event === "workflow_dispatch" && j.head_branch === "dev" && j.head_sha === base &&
    j.display_title === "screen judge #" + pr + " " + head && j.status === "completed" && j.conclusion === judge.conclusion &&
    sameRepo(j.repository) && sameRepo(j.head_repository);
  const actual = await port.get("/actions/runs/" + runId); need(checkJudge(actual));
  const artifacts = id => listed(port, "/actions/runs/" + id + "/artifacts", "artifacts");
  const files = await artifacts(runId);
  const ra = uniqueArtifact(files,receiptName(pr,head,judge.run_attempt),runId);
  const ja = uniqueArtifact(files,"screen-judge-" + pr + "-" + head,runId);
  const read = port.readArtifactJson?.bind(port) ?? ((a,f) => readHeldArtifactJson(repo,a,f));
  const receipt = await read(ra,"receipt.json");
  if (observedReceipt !== undefined || receiptId !== undefined) need(ra.id === receiptId && digest(receipt) === digest(observedReceipt));
  const judgment = await read(ja,"judge.json");
  const kind = classifyOrdinaryStop({pull,judge:actual,receipt,judgment});
  if (kind === "blocked") return {kind};
  // Old indeterminate receipts do not say whether the judge could read earlier evidence.
  // In particular, never grant an ordinary override when a newer STOP was skipped.
  need(Number.isFinite(Date.parse(pull.created_at)));
  const judgeList = await listed(port, "/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&created=" +
    encodeURIComponent(">=" + pull.created_at), "workflow_runs");
  const prefix = "screen judge #" + pr + " ";
  need(judgeList.every(x => typeof x.display_title === "string" && x.display_title.trim()));
  const history = judgeList.filter(x => x.display_title.startsWith(prefix)).sort((a,b)=>b.id-a.id);
  need(checkJudge(history[0]));
  const prior = history[1];
  need((prior?.id ?? null) === judgment.previousRun);
  if (prior) {
    const sha = prior.display_title.slice(prefix.length);
    need(oid(sha) && prior.workflow_id === jw.id && prior.path === jw.path && prior.event === "workflow_dispatch" &&
      prior.head_branch === "dev" && oid(prior.head_sha) && id(prior.run_attempt) && prior.status === "completed" &&
      ["success","failure"].includes(prior.conclusion) && sameRepo(prior.repository) && sameRepo(prior.head_repository));
    const oldFiles = await artifacts(prior.id);
    const oldRa = uniqueArtifact(oldFiles,receiptName(pr,sha,prior.run_attempt),prior.id);
    const oldJa = uniqueArtifact(oldFiles,"screen-judge-" + pr + "-" + sha,prior.id);
    const oldR = await read(oldRa,"receipt.json"), old = await read(oldJa,"judge.json");
    need(oldR?.version === 1 && oldR.pr === pr && oldR.head === sha && oldR.base === prior.head_sha &&
      oldR.judgeRun === prior.id && oldR.judgeAttempt === prior.run_attempt && hash(oldR.judgment) && oldR.judgment === digest(old) &&
      old?.schemaVersion === 1 && old.pr === pr && old.runId === prior.id && old.head === sha &&
      (old.heldBasis === null && old.decision?.stop === false && prior.conclusion === "success" ||
       old.heldBasis === judgment.basis.digest && old.decision?.stop === true && prior.conclusion === "failure"));
  }
  const runs = await listed(port,"/actions/workflows/screen-capture.yml/runs?event=pull_request&head_sha=" + head,"workflow_runs");
  const candidate = r => r.head_sha === head && r.event === "pull_request" && (!r.pull_requests?.length || r.pull_requests.some(p => p.number === pr));
  const c = runs.filter(candidate).sort((a,b) => b.id-a.id)[0];
  const checkCapture = r => r?.id === receipt.captureRun && r.run_attempt === receipt.captureAttempt && r.workflow_id === cw.id &&
    r.path === cw.path && r.head_sha === head && r.event === "pull_request" && r.status === "completed" && r.conclusion === "success" &&
    sameRepo(r.repository) && sameRepo(r.head_repository) && Array.isArray(r.pull_requests) &&
    r.pull_requests.filter(p=>p.number===pr && p.head?.sha===head && p.base?.ref==="dev" && p.base.sha===base).length===1;
  need(checkCapture(c));
  const ca = uniqueArtifact(await artifacts(c.id),captureName(head,c.run_attempt),c.id);
  need(ca.id === receipt.captureArtifact);
  const current = await port.get("/pulls/" + pr);
  need(prOpen(current) && basisKey(current) === basisKey(pull) && checkJudge(await port.get("/actions/runs/" + runId)) &&
    checkCapture(await port.get("/actions/runs/" + c.id)));
  return {kind,token:digest([pr,base,head,runId,actual.run_attempt,ra.id,ra.digest,ja.id,ja.digest,ca.id,ca.digest,kind])};
}
export async function readOrdinaryStop(args) { return (await readOrdinaryDisposition(args)).kind; }
