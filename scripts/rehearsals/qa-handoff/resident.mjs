import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fixtureBranch, requireFact } from "./fixture.mjs";

export function residentSession(installed, input, files, signal) {
  const { atomicWrite, clearState, lifecycleOf, matchesBinding, readState, recordedChildren, residentLock, runnerCall,
    sessionView, withGuard } = installed;
  const session = randomUUID();
  const poller = { pid: process.pid, nonce: randomUUID() };
  const policy = { schemaVersion: 1, session, commit: true, propose: false };
  const host = "synthetic-qa-rehearsal";
  const target = { server: input.server, token: input.token, project: input.config.project.slug, client: "codex" };
  let local = false;
  let started = false;

  function owns(state) {
    return state?.lock.id === session && state.lock.client === "codex" && state.lock.mode === "resident"
      && state.lock.runnerLease === true && state.lock.host === host && state.lock.poller?.pid === poller.pid
      && state.lock.poller?.nonce === poller.nonce && matchesBinding(state.lock.binding, input.binding)
      && isDeepStrictEqual(state.policy, policy);
  }

  const request = (payload, abort) => {
    const timeout = AbortSignal.timeout(10000);
    return runnerCall(target, { ...payload, session }, { signal: abort ? AbortSignal.any([abort, timeout]) : timeout });
  };

  async function localOwner() {
    return withGuard(files, () => {
      const state = readState(files);
      requireFact(owns(state) && lifecycleOf(state) === "active" && !state.lock.unsettled, "Synthetic resident session ownership changed");
      state.lock.seenAt = new Date().toISOString();
      atomicWrite(files.lock, state.lock);
      return { event: "owned", ...sessionView(state) };
    });
  }

  return {
    session,
    async start(directory) {
      signal.throwIfAborted();
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      await withGuard(files, () => {
        requireFact(readState(files) === null && !existsSync(files.stop), "Synthetic checkout already has session state");
        const at = new Date().toISOString();
        const lock = residentLock({ session, binding: input.binding, client: "codex", host, at });
        atomicWrite(files.policy, policy);
        try { atomicWrite(files.lock, { ...lock, poller: { ...poller, at } }); }
        catch (error) {
          try { unlinkSync(files.policy); }
          catch (cleanup) {
            throw Object.assign(new AggregateError([error, cleanup], "Synthetic resident start cleanup was not confirmed"), { cleanupFailed: true });
          }
          throw error;
        }
        local = true;
      });
      started = true;
      const result = await request({ op: "start", mode: "resident", host, branch: fixtureBranch, permission: "scoped", autostart: false }, signal);
      requireFact(result.kind === "ok" && !result.paused && !result.stop, "Synthetic runner lease start refused");
    },
    async guard({ remote }) {
      signal.throwIfAborted();
      const owned = await localOwner();
      if (!remote) return owned;
      const result = await request({ op: "beat", state: "working" }, signal);
      requireFact(result.kind === "ok" && !result.paused && !result.stop, "Synthetic runner lease is unavailable");
      return localOwner();
    },
    async assertSettled() {
      return withGuard(files, () => {
        const state = readState(files);
        requireFact(owns(state) && !state.lock.unsettled && recordedChildren(state.lock).length === 0,
          "Synthetic resident children have not settled");
      });
    },
    async close(db, projectId) {
      if (!local) return;
      const check = () => {
        const state = readState(files);
        requireFact(owns(state) && !state.lock.unsettled && recordedChildren(state.lock).length === 0,
          "Synthetic resident children or owner remain unresolved");
        return state;
      };
      await withGuard(files, () => {
        const state = check();
        atomicWrite(files.lock, { ...state.lock, lifecycle: "stopping" });
      });
      if (started) {
        const result = await request({ op: "stop", reason: "owner" });
        requireFact(result.kind === "ok" && await db.runner.count({ where: { projectId } }) === 0, "Synthetic runner lease stop was not confirmed");
      }
      await withGuard(files, () => {
        requireFact(lifecycleOf(check()) === "stopping", "Synthetic resident release authority changed");
        clearState(files);
        requireFact(readState(files) === null && !existsSync(files.stop), "Synthetic resident release was not confirmed");
      });
    },
  };
}
