import { basisDigest } from "./verdict.mjs";
import { basisKey, captureName, digest } from "./shadow-policy.mjs";
import { REQUIRED_WIDTHS } from "./scope.mjs";

const positive = n => Number.isSafeInteger(n) && n > 0;
const hash = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const oid = x => typeof x === "string" && /^[a-f0-9]{40}$/.test(x);
const empty = x => Array.isArray(x) && x.length === 0;
const key = (route,width) => JSON.stringify([route,width]);

// Conservative observation for explicit screen checks only. A matching candidate
// is still a STOP, not permission to adopt a changed basis.
function allObserved({judgment:j,report,result}) {
  const checks = j.basis.screenChecks?.checks, statements = j.statements;
  if (j.decision.reasons.length !== 1 || j.decision.reasons[0] !== "basis-changed" || j.basis.digest === j.heldBasis ||
      result.previousUnread !== false || result.toolsChanged !== false || !empty(result.unreadDocs) ||
      j.toolsChanged !== false || j.failure !== null || !empty(j.noScene) || !empty(j.dropped) ||
      !empty(report.errors) || !empty(report.skipped) || !Array.isArray(report.results) ||
      !Array.isArray(checks) || !checks.length || !Array.isArray(statements) || statements.length !== checks.length ||
      !Array.isArray(j.screens) || !Array.isArray(report.retainedHeadTargets)) return false;
  const byId = new Map(j.basis.sources.map(s => [s.id,s.id === "summary" ? s.id : s.path]));
  if (byId.size !== j.basis.sources.length) return false;
  const numbers = new Set(), claimed = new Set(), byTarget = new Map();
  for (const s of statements) {
    if (!s || !positive(s.number) || numbers.has(s.number) || !byId.has(s.source) || typeof s.target !== "string" || !s.target) return false;
    const matches = checks.filter(c => c && c.source === byId.get(s.source) && c.statement === s.text && c.target === s.target);
    if (matches.length !== 1 || claimed.has(matches[0])) return false;
    claimed.add(matches[0]); numbers.add(s.number);
    if (!byTarget.has(s.target)) byTarget.set(s.target,new Set());
    byTarget.get(s.target).add(s.number);
  }
  const targets = [...byTarget.keys()].sort();
  const subjects = j.basis.screenChecks?.subjects;
  if (!Array.isArray(subjects) || subjects.length !== targets.length ||
      subjects.some(s => !s || !byTarget.has(s.target) ||
        (s.target.startsWith("scene:") ? !hash(s.sceneDigest) : s.sceneDigest !== null)) ||
      new Set(subjects.map(s => s.target)).size !== subjects.length ||
      JSON.stringify(targets) !== JSON.stringify(report.retainedHeadTargets)) return false;
  const expected = new Map(), captured = new Set();
  for (const row of report.results) {
    if (!row || typeof row.route !== "string" || !row.route || !REQUIRED_WIDTHS.includes(row.width) ||
        !["same","changed","added","removed"].includes(row.result)) return false;
    const k = key(row.route,row.width);
    if (captured.has(k)) return false;
    captured.add(k);
    if (row.result === "same" && !byTarget.has(row.route)) continue;
    if (!byTarget.has(row.route) || typeof row.name !== "string" || !row.name ||
        row.pictures?.head !== "images/" + row.name + ".head.png") return false;
    expected.set(k,row);
  }
  if (targets.some(route => REQUIRED_WIDTHS.some(width => !expected.has(key(route,width)))) ||
      expected.size !== j.screens.length) return false;
  for (const s of j.screens) {
    if (!s) return false;
    const k = key(s.route,s.width), row = expected.get(k), applicable = byTarget.get(s.route);
    if (!row || s.name !== row.name || s.result !== row.result || s.verdict !== "match" ||
        !Array.isArray(s.answers) || s.answers.length !== applicable.size) return false;
    const seen = new Set();
    for (const answer of s.answers) {
      if (answer?.verdict !== "held" || !applicable.has(answer.number) || seen.has(answer.number)) return false;
      seen.add(answer.number);
    }
    expected.delete(k);
  }
  return !expected.size;
}

// An audit artifact only. Intentionally never consumed by decide() or evaluate().
export function makeHeldEvidence({repo,pull,capture,report,artifact,result,judgment:j,receipt:r}) {
  if (!j?.decision?.stop || !Array.isArray(j.decision.reasons) || !j.decision.reasons.length ||
      !hash(j.heldBasis) || !hash(j.basis?.digest) || !Array.isArray(j.basis.sources) ||
      j.basis.sources.some(s => !s || typeof s.id !== "string" || typeof s.text !== "string") ||
      j.basis.digest !== basisDigest(j.basis.sources,j.basis.screenChecks) || j.schemaVersion !== 1 ||
      !r || r.version !== 1 || !["mismatch","indeterminate"].includes(r.verdict) ||
      !pull || pull.state !== "open" || pull.base?.ref !== "dev" || !positive(pull.base.repo?.id) ||
      pull.base.repo.full_name !== repo || pull.head?.repo?.id !== pull.base.repo.id || pull.head.repo.full_name !== repo ||
      !oid(pull.head.sha) || !oid(pull.base.sha) || !positive(pull.number) ||
      j.pr !== pull.number || r.pr !== j.pr || r.head !== pull.head.sha || j.head !== r.head ||
      r.base !== pull.base.sha || r.basis !== basisKey(pull) || r.judgment !== digest(j) ||
      !positive(j.runId) || r.judgeRun !== j.runId || !positive(r.judgeAttempt) ||
      capture?.event !== "pull_request" || capture.path !== ".github/workflows/screen-capture.yml" ||
      capture.head_sha !== j.head || !positive(capture.id) || !positive(capture.run_attempt) ||
      j.captureRun !== capture.id || r.captureRun !== capture.id || r.captureAttempt !== capture.run_attempt ||
      !positive(artifact?.id) || artifact.expired !== false || r.captureArtifact !== artifact.id ||
      artifact.name !== captureName(j.head,capture.run_attempt) || report?.baseSha !== r.base || report.headSha !== r.head ||
      report.artifact !== artifact.name || String(report.runId) !== String(capture.id)) return null;
  return { kind:"held-screen-evidence", version:1, repository:{name:repo,id:pull.base.repo.id},
    coverage:allObserved({judgment:j,report,result}) ? "all-scoped-assertions-observed" : "not-proven",
    reportDigest:digest(report), report, signals:{ previousUnread:result.previousUnread,
      unreadDocs:result.unreadDocs, toolsChanged:result.toolsChanged }, receipt:r, judgment:j };
}
