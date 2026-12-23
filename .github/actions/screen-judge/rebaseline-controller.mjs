import { basisKey, digest } from "./shadow-policy.mjs";

const REPO = "Sangeok/stagekeeper";
const REPO_ID = 1350406315;
const OWNER_ID = 103489700;
const HOUR = 3600000;
const id = n => Number.isSafeInteger(n) && n > 0;
const hash = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const oid = s => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
const requireThat = (condition, message) => { if (!condition) throw new Error(message); };
const same = (a,b) => digest(a) === digest(b);
const observed = "all-scoped-assertions-observed";

export function checkPull(p, pr, head) {
  requireThat(id(pr) && oid(head) && p?.number === pr && p.state === "open" && p.draft === false &&
    p.base?.ref === "dev" && oid(p.base.sha) && p.head?.sha === head && [p.base.repo,p.head.repo].every(
      r => r?.id === REPO_ID && r.full_name === REPO && r.owner?.id === OWNER_ID), "Ineligible repository, branch or PR revision");
  return p;
}

function checkProof(chain, p, run, attempt) {
  const cur = chain?.current, old = chain?.original;
  requireThat(chain?.repository?.name === REPO && chain.repository.id === REPO_ID && chain.pr === p.number &&
    hash(chain.fingerprint) && old && cur && cur.head === p.head.sha && cur.base === p.base.sha &&
    cur.basisKey === basisKey(p) && cur.bodyDigest === digest(p.body ?? "") &&
    cur.coverage === observed && cur.runId === run && cur.attempt === attempt &&
    hash(old.heldBasis) && old.heldBasis === cur.heldBasis && old.currentBasis === old.heldBasis &&
    hash(cur.currentBasis) && cur.currentBasis !== old.heldBasis && old.runId < cur.runId &&
    [old,cur].every(e => [e.runId,e.attempt,e.captureRun,e.captureAttempt,e.captureArtifact,e.receiptArtifact,e.judgmentArtifact].every(id) &&
      [e.head,e.base].every(oid) && [e.basisKey,e.judgeDigest].every(hash) && [e.receiptArchiveDigest,e.judgmentArchiveDigest,e.captureArchiveDigest].every(x => typeof x === "string" && /^sha256:[a-f0-9]{64}$/.test(x))),
  "Both independently verified, exact held proofs and complete scoped observations are required");
  return cur;
}

function checkComment(c,p, grant, finishedAt, now, consumed) {
  const prefix = "/stagekeeper intent-changed v2:" + grant.fingerprint + " ";
  const reason = typeof c?.body === "string" && c.body.startsWith(prefix) ? c.body.slice(prefix.length) : "";
  const created = Date.parse(c?.created_at), finished = Date.parse(finishedAt);
  requireThat(id(grant.commentId) && c?.id === grant.commentId && c.user?.id === OWNER_ID && c.user.type === "User" &&
    c.issue_url === "https://api.github.com/repos/" + REPO + "/issues/" + p.number &&
    c.unedited === true && c.created_at === c.updated_at && reason.length >= 1 && reason.length <= 500 &&
    reason.trim() === reason && !/[\p{C}\p{Zl}\p{Zp}]/u.test(reason) &&
    Number.isSafeInteger(now) && created >= finished && created <= now && (consumed || now < created + HOUR),
    "Owner authorization missing, stale, edited, revoked or expired");
  return {actor:OWNER_ID,commentId:c.id,reason,createdAt:created,expiresAt:created+HOUR};
}

function checkCapture(c,p, cur, next) {
  requireThat(c?.repository?.id === REPO_ID && c.repository.full_name === REPO &&
    c.head_repository?.id === REPO_ID && c.head_repository.full_name === REPO && c.head_sha === p.head.sha &&
    c.path === ".github/workflows/screen-capture.yml" && c.event === "pull_request" &&
    c.id === cur.captureRun && c.run_attempt === cur.captureAttempt + Number(next) &&
    c.status === "completed" && c.conclusion === "success" && c.pull_requests?.some(link =>
      link.number === p.number && link.head?.sha === p.head.sha && link.base?.ref === "dev"),
    "Latest capture is not the exact expected completed attempt");
}

function checkRequest(r) {
  requireThat(oid(r?.head) && hash(r.fingerprint) && [r.pr,r.runId,r.commentId,r.controllerRun].every(id) && r.attempt === 1 && r.controllerRun > r.runId,
    "Invalid rebaseline operation identity");
}

export async function reserveRebaseline(port, request) {
  checkRequest(request);
  const {head,pr,runId,attempt,fingerprint,controllerRun,commentId} = request;
  const intended = {version:2,phase:"reserved",pr,head,runId,attempt,fingerprint,controllerRun,commentId};
  const validate = async () => {
    const p = checkPull(await port.pull(pr), pr, head);
    await port.requireTrustedRollout(p);
    const chain = await port.inspect(p,runId,attempt);
    const cur = checkProof(chain,p,runId,attempt);
    requireThat(chain.fingerprint === fingerprint, "Authorization fingerprint does not match verified original and corrected proofs");
    requireThat(await port.collisions(head) === 1, "Head must identify exactly one open dev PR");
    checkCapture(await port.latestCapture(p),p,cur,false);
    requireThat(id(cur.captureAttempt + 1), "Invalid next capture attempt");
    const auth = checkComment(await port.ownerComment(commentId),p,request,
      await port.judgeFinished(runId,attempt),port.now(),false);
    return {captureRun:cur.captureRun, authorization:auth, key:basisKey(p)};
  };
  const start = await validate();
  requireThat(await port.journal(head) === null, "This head already has a reservation; a reservation cannot be replayed or replaced");
  await port.reserve(intended);
  requireThat(same(await port.journal(head),intended), "Reservation was not read back");
  await port.block(intended);
  requireThat(await port.blocked(intended), "Pending verdict was not read back");
  requireThat(same(await validate(),start) && same(await port.journal(head),intended) && await port.blocked(intended),
    "State changed before dispatch");
  await port.rerunCapture(start.captureRun);
  const dispatched = { ...intended,phase:"dispatched" };
  await port.confirmDispatch(dispatched);
  requireThat(same(await port.journal(head),dispatched), "Dispatch receipt was not read back");
  return dispatched;
}

export async function observeRebaseline(port, record, latest) {
  checkRequest(record);
  requireThat(record.version === 2 && ["dispatched","consumed"].includes(record.phase), "Invalid rebaseline journal");
  const {pr,head,runId,attempt,commentId,fingerprint} = record;
  const p = checkPull(await port.pull(pr),pr,head);
  await port.requireTrustedRollout(p);
  requireThat(await port.collisions(head) === 1, "Head must identify exactly one open dev PR");
  requireThat(id(latest?.runId) && latest.runId > record.controllerRun && latest.attempt === 1, "Awaiting a new independent judge run");
  const consumed = record.phase === "consumed";
  requireThat(!consumed || record.freshRun === latest.runId && record.freshAttempt === latest.attempt, "Consumed proof is not transferable");
  const oldChain = await port.inspect(p,runId,attempt,latest);
  const old = checkProof(oldChain,p,runId,attempt);
  requireThat(oldChain.fingerprint === fingerprint, "Authorized proofs changed");
  checkCapture(await port.latestCapture(p),p,old,true);
  const freshChain = await port.inspect(p,latest.runId,latest.attempt);
  const fresh = checkProof(freshChain,p,latest.runId,latest.attempt);
  requireThat(same(oldChain.original,freshChain.original) &&
    freshChain.lineage?.[1]?.runId === old.runId && freshChain.lineage[1].attempt === old.attempt &&
    freshChain.lineage[1].judgeDigest === old.judgeDigest && fresh.currentBasis === old.currentBasis &&
    fresh.captureRun === old.captureRun && fresh.captureAttempt === old.captureAttempt + 1 &&
    fresh.captureArtifact !== old.captureArtifact && fresh.receiptArtifact !== old.receiptArtifact &&
    fresh.judgmentArtifact !== old.judgmentArtifact && fresh.judgeDigest !== old.judgeDigest,
    "Fresh independently complete evidence is not the one authorized successor");
  const now = port.now();
  const auth = checkComment(await port.ownerComment(commentId),p,record,await port.judgeFinished(runId,attempt),now,consumed);
  const finished = Date.parse(await port.judgeFinished(latest.runId,latest.attempt));
  const t = await port.timeline(p,record,fresh);
  requireThat(Object.values(t).every(Number.isFinite) && t.reserved >= auth.createdAt && t.dispatched >= t.reserved &&
    t.captureStart > t.reserved && t.captured >= t.captureStart && t.judgeCreated >= t.captured &&
    t.judgeStart >= t.judgeCreated && finished >= t.judgeStart && finished >= t.dispatched && finished < auth.expiresAt && finished <= now,
    "Fresh evidence did not complete during the authorization window");
  const snapshot = digest([oldChain.fingerprint,freshChain.fingerprint,basisKey(p),auth,latest.runId,latest.attempt]);
  requireThat(!consumed || snapshot === record.snapshot, "Consumed evidence changed");
  checkCapture(await port.latestCapture(p),p,old,true);
  requireThat(basisKey(checkPull(await port.pull(pr),pr,head))===basisKey(p), "Pull changed while verifying the fresh result");
  return { ...record, phase:"consumed", freshRun:latest.runId, freshAttempt:latest.attempt,snapshot };
}

export async function consumeRebaseline(port, record, readLatest) {
  const verify = async () => {
    const latest = await readLatest();
    return await observeRebaseline(port,record,latest);
  };
  requireThat(same(await port.journal(record.head),record), "Stale journal");
  const held = await verify();
  requireThat(same(held,await verify()) && same(await port.journal(record.head),record), "Concurrent evidence change");
  if (record.phase === "dispatched") await port.consume(held);
  requireThat(same(await port.journal(record.head),held) &&
    same(held,await observeRebaseline(port,held,await readLatest())), "Could not confirm exact consumed rebaseline");
  return {state:"success",description:"Fresh independently matched screen evidence [v2:"+held.snapshot+"]",receipt:held.snapshot};
}
