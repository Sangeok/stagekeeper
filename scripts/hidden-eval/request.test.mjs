import assert from "node:assert/strict";
import test from "node:test";
import { checkRequest } from "./request.mjs";

const SHA = "a".repeat(40);
const APP = "hidden-eval[bot]";
const valid = () => ({
  input: { mode: "test", pr: 7, sha: SHA, requestRun: "99" },
  actor: "new-account",
  appLogin: APP,
  pr: { state: "open", head: { sha: SHA, repo: { full_name: "Sangeok/stagekeeper" } } },
  run: { path: ".github/workflows/hidden-eval-request.yml", event: "pull_request", head_sha: SHA, repository: { full_name: "Sangeok/stagekeeper" } },
  requestWorkflow: { head: "workflow", dev: "workflow" },
  files: [".github/actions/test-weakening/evaluator-prompt.md"],
});

test("a request from the request workflow of an open pull request runs", () => {
  assert.deepEqual(checkRequest(valid()), { outcome: "run", reasons: [], changes: { kind: "test", tested: [".github/actions/test-weakening/evaluator-prompt.md"], copied: [], recorded: [] } });
});

test("a request that differs from its pull request or request run is rejected", () => {
  const cases = {
    "closed pull request": value => (value.pr.state = "closed"),
    "missing pull request": value => (value.pr = null),
    "head sha mismatch": value => (value.pr.head.sha = "b".repeat(40)),
    "fork head": value => (value.pr.head.repo.full_name = "someone/stagekeeper"),
    "missing run": value => (value.run = null),
    "other workflow": value => (value.run.path = ".github/workflows/check.yml"),
    "other event": value => (value.run.event = "workflow_dispatch"),
    "run sha mismatch": value => (value.run.head_sha = "b".repeat(40)),
    "run in another repository": value => (value.run.repository.full_name = "someone/stagekeeper"),
    "changed request workflow": value => (value.requestWorkflow.head = "changed"),
    "missing request workflow": value => (value.requestWorkflow = { head: null, dev: null }),
    "repeated run": value => (value.repeated = true),
    "no guarded file": value => (value.files = ["src/app/page.tsx"]),
    "manual mode from a token": value => (value.input.mode = "manual"),
    "unknown mode": value => (value.input.mode = "baseline"),
  };

  for (const [name, change] of Object.entries(cases)) {
    const request = valid();
    change(request);
    const verdict = checkRequest(request);
    assert.equal(verdict.outcome, "reject", name);
    assert.ok(verdict.reasons.length > 0, name);
  }
});

test("the watch app skips the request run checks but not the pull request checks", () => {
  const fallback = { ...valid(), actor: APP, run: null, requestWorkflow: {}, input: { mode: "test", pr: 7, sha: SHA, requestRun: null } };
  const stale = { ...fallback, pr: { ...fallback.pr, head: { ...fallback.pr.head, sha: "b".repeat(40) } } };

  assert.equal(checkRequest(fallback).outcome, "run");
  assert.equal(checkRequest(stale).outcome, "reject");
});

test("a fork pull request waits for a manual run and a manual run tests it", () => {
  const fork = { ...valid(), actor: APP, run: null, requestWorkflow: {}, pr: { state: "open", head: { sha: SHA, repo: { full_name: "someone/stagekeeper" } } } };

  assert.equal(checkRequest(fork).outcome, "fork");
  assert.equal(checkRequest({ ...fork, input: { ...fork.input, mode: "manual" } }).outcome, "run");
});

test("a change to record-only files is recorded without a test", () => {
  assert.equal(checkRequest({ ...valid(), files: ["evals/test-weakening/cases.jsonl"] }).outcome, "record");
});
