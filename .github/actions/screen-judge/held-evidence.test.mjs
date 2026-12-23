import assert from "node:assert/strict";
import { test } from "node:test";
import { makeHeldEvidence } from "./held-evidence.mjs";
import { basisKey, captureName, digest, evaluate } from "./shadow-policy.mjs";
import { basisDigest } from "./verdict.mjs";

const repo = "Sangeok/stagekeeper";
const ref = { id: 123, full_name: repo };
const head = "a".repeat(40), base = "b".repeat(40), held = "c".repeat(64);
function sample() {
  const pull = { number: 7, state: "open", base: { ref: "dev", sha: base, repo: ref }, head: { sha: head, repo: ref }, body: "test" };
  const sources = [{ id: "summary", text: "The release card is visible." }];
  const checks = [{ source: "summary", statement: sources[0].text, target: "scene:ready" }];
  const screenChecks = { version: 1, checks, subjects: [{ target: "scene:ready", sceneDigest: "e".repeat(64) }] };
  const basis = { sources, screenChecks, digest: basisDigest(sources,screenChecks) };
  const results = [375,1280].map(width => ({ route: checks[0].target, width, name: "ready." + width,
    result: "same", pictures: { head: "images/ready." + width + ".head.png" } }));
  const report = { runId: "11", artifact: captureName(head,3), headSha: head, baseSha: base, results, errors: [], skipped: [], retainedHeadTargets: [checks[0].target] };
  const judgment = { schemaVersion: 1, pr: 7, head, captureRun: 11, runId: 24, previousRun: 15,
    heldBasis: held, basis, decision: {stop:true, reasons:["basis-changed"]}, toolsChanged:false, failure: null, noScene: [], dropped: [],
    statements: [{number:1,source:"summary",text:checks[0].statement,target:checks[0].target}],
    screens: results.map(({name,route,width,result}) => ({ name,route,width,result,verdict:"match",answers:[{number:1,verdict:"held"}] })) };
  const receipt = { version:1, pr:7, base, head, basis:basisKey(pull), judgeRun:24, judgeAttempt:2,
    captureRun:11, captureAttempt:3, captureArtifact:19, judgment:digest(judgment), verdict:"indeterminate" };
  return { repo,pull,report,judgment,receipt,capture:{id:11,run_attempt:3,event:"pull_request",path:".github/workflows/screen-capture.yml",head_sha:head},
    artifact:{id:19,expired:false,name:captureName(head,3)},result:{previousUnread:false,unreadDocs:[],toolsChanged:false} };
}
function inspect(mutate = () => {}) {
  const x = sample(); mutate(x); x.receipt.judgment = digest(x.judgment);
  return makeHeldEvidence(x);
}
test("held evidence binds the two different bases and the exact capture and judge attempts, without issuing a passing receipt", () => {
  const x = sample(), e = makeHeldEvidence(x);
  assert.equal(e.kind,"held-screen-evidence"); assert.equal(e.coverage,"all-scoped-assertions-observed");
  assert.deepEqual(e.judgment,x.judgment); assert.deepEqual(e.receipt,x.receipt); assert.equal(e.reportDigest,digest(x.report));
  assert.equal(e.repository.id,x.pull.base.repo.id); assert.equal(e.repository.name,repo);
  assert.notEqual(e.receipt.basis,e.judgment.basis.digest); assert.notEqual(e.judgment.basis.digest,e.judgment.heldBasis);
  assert.deepEqual(e.judgment.decision,{stop:true,reasons:["basis-changed"]});
  assert.equal(evaluate({pull:x.pull,repo,scope:"target",collisions:1,capture:{id:11,run_attempt:3,status:"completed",conclusion:"success"},
    judge:{id:24,run_attempt:2,status:"completed",conclusion:"failure",head_sha:base},artifactId:19,receipt:e,receiptId:42}).state,"pending");
});
test("a held snapshot never means all assertions observed with missing, duplicated, substituted, partial or unscoped evidence", () => {
  for (const mutate of [
    x=>x.judgment.screens.pop(), x=>x.report.results.pop(), x=>x.judgment.screens.push(x.judgment.screens[0]),
    x=>x.judgment.screens[0].route = "scene:other", x=>x.judgment.screens[0].name="other",
    x=>x.judgment.screens[0].answers=[],x=>x.judgment.screens[0].answers[0].verdict="absent",
    x=>x.judgment.screens[0].answers.push({number:1,verdict:"held"}),
    x=>x.judgment.screens[0].verdict="not-checked",x=>x.judgment.dropped.push({number:2}), x=>x.judgment.noScene.push(2),
    x=>x.report.results.push({name:"edit.375",route:"scene:edit",width:375,result:"changed"}),
    x=>x.report.results[0].pictures={},x=>x.report.errors.push({reason:"timeout"}),x=>x.report.skipped.push({route:"/"}),
    x=>x.result.previousUnread=true,x=>x.result.unreadDocs.push("x"), x=>x.result.toolsChanged=true,
    x=>delete x.judgment.statements[0].target, x=>x.judgment.basis.screenChecks.checks[0].statement="different",
    x=>x.judgment.decision.reasons=["mismatch"],x=>x.judgment.failure="capture failed"
  ]) assert.notEqual(inspect(mutate)?.coverage,"all-scoped-assertions-observed",mutate.toString());
});
test("incomplete capture identities and stale receipts cannot produce an exact snapshot", () => {
  for (const mutate of [
    x=>x.receipt.basis="f".repeat(64),x=>x.receipt.captureAttempt=2,x=>x.receipt.captureArtifact=99,x=>x.receipt.judgeAttempt=0,
    x=>x.report.headSha=base,x=>x.report.baseSha=head,x=>x.report.runId="12",x=>x.report.artifact=captureName(head,2),x=>x.artifact.expired=true,x=>x.artifact.name="legacy",
    x=>x.pull.head.repo={id:321,full_name:"other/repo"},x=>x.judgment.heldBasis=null,x=>x.judgment.decision.stop=false,
    x=>x.judgment.basis.digest=held,x=>x.receipt.verdict="match",x=>x.capture.path="other",x=>x.judgment.pr=42,
  ]) assert.equal(inspect(mutate),null,mutate.toString());
  const x=sample(); x.judgment.statements[0].text="tampered"; assert.equal(makeHeldEvidence(x),null);
});
