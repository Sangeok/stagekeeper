import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import * as localSession from "../../../plugin/runtime/local-session.mjs";
import { residentSession } from "./resident.mjs";

async function setup(t) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "qa-rehearsal-session-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, ".git", "harness");
  const files = localSession.stateFiles(directory);
  const server = "http://127.0.0.1:45441";
  const input = { server, token: "synthetic-test-token", config: { project: { slug: "fixture" } },
    binding: { root, project: "fixture", server, configHash: "a".repeat(64), tokenHash: "b".repeat(64) } };
  let lease = null;
  let stopRefused = false;
  const calls = [];
  const installed = { ...localSession,
    async runnerCall(_target, request) {
      calls.push(request.op);
      if (request.op === "start") lease = request.session;
      else if (request.op === "stop" && stopRefused) return { kind: "transient" };
      else if (request.session !== lease) return { kind: "replaced" };
      else if (request.op === "stop") lease = null;
      return { kind: "ok", paused: false, stop: null };
    },
  };
  const controller = new AbortController();
  const owner = residentSession(installed, input, files, controller.signal);
  await owner.start(directory);
  return { input, files, owner, controller, calls, directory, installed,
    db: { runner: { count: async () => Number(Boolean(lease)) } }, failStop: () => { stopRefused = true; } };
}

test("releases its lease and local state after the run has been interrupted", async t => {
  const { owner, controller, files, calls, db } = await setup(t);
  const guarded = await owner.guard({ remote: true });
  assert.equal(guarded.event, "owned");
  assert.deepEqual(guarded.policy, { commit: true, propose: false });
  controller.abort();
  await owner.close(db, "fixture");
  assert.deepEqual(calls, ["start", "beat", "stop"]);
  assert.equal(localSession.readState(files), null);
});

test("retains a live registered child and makes no lease stop request", async t => {
  const { owner, input, files, calls, db } = await setup(t);
  const child = { pid: process.pid, nonce: "owned-test-child" };
  await localSession.registerChild(files, owner.session, input.binding, child);
  await assert.rejects(owner.close(db, "fixture"), /unresolved/);
  assert.equal(localSession.readState(files).lock.lifecycle, "active");
  assert.deepEqual(calls, ["start"]);
  await localSession.settleChild(files, owner.session, child);
  await owner.close(db, "fixture");
});

test("does not stop or release a replaced resident session", async t => {
  const { owner, files, calls, db } = await setup(t);
  const original = localSession.readState(files);
  await localSession.withGuard(files, () => {
    localSession.atomicWrite(files.lock, { ...original.lock, poller: { pid: process.pid, nonce: "different-owner" } });
  });
  await assert.rejects(owner.guard({ remote: true }), /ownership changed/);
  await assert.rejects(owner.close(db, "fixture"), /unresolved/);
  assert.equal(localSession.readState(files).lock.poller.nonce, "different-owner");
  assert.deepEqual(calls, ["start"]);
  await localSession.withGuard(files, () => localSession.atomicWrite(files.lock, original.lock));
  await owner.close(db, "fixture");
});

test("retains the local lock if the lease stop result is uncertain", async t => {
  const { owner, files, calls, db, failStop } = await setup(t);
  failStop();
  await assert.rejects(owner.close(db, "fixture"), /lease stop was not confirmed/);
  assert.equal(localSession.readState(files).lock.id, owner.session);
  assert.equal(localSession.readState(files).lock.lifecycle, "stopping");
  assert.deepEqual(calls, ["start", "stop"]);
});
