import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { liveReportDriver } from "./live-driver.mjs";

function scriptedRole(t, run, authorize = async () => {}) {
  const scratch = mkdtempSync(path.join(realpathSync.native(tmpdir()), "harness-role-scripted-test-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const policy = { ":root": "deny", [scratch]: "write" };
  const observed = { turns: 0, settlements: 0, records: [] };
  const driver = liveReportDriver({
    async dispatchFreshRole(_input, _files, _session, _binding, operations) {
      operations.createRoleFiles(policy, "qa-verifier");
      return run(operations);
    },
    createRoleFiles(filesystem, agent) {
      assert.equal(filesystem, policy);
      assert.equal(agent, "qa-verifier");
    },
  });
  const dispatch = () => driver.dispatch({}, {}, "fixture-session", {}, {
    beforeQaReportTurn: async () => {
      await authorize();
      observed.turns++;
    },
    qaReportSettled: () => { observed.settlements++; },
    record(event) { observed.records.push(event.event); },
  });
  return { dispatch, scratch, observed, cleanup: driver.cleanup };
}

test("passes one authorized settled QA report turn and disposes its scratch", async t => {
  const fixture = scriptedRole(t, async operations => {
    await operations.beforeQaReportTurn();
    operations.qaReportSettled();
    return { done: true };
  });
  assert.deepEqual(await fixture.dispatch(), { done: true });
  assert.deepEqual(fixture.observed, { turns: 1, settlements: 1, records: [] });
  fixture.cleanup();
  assert.equal(existsSync(fixture.scratch), false);
});

test("refuses model completion without an authorized QA report turn", async t => {
  const fixture = scriptedRole(t, async operations => {
    operations.qaReportSettled();
    return { done: true };
  });
  await assert.rejects(fixture.dispatch(), /turn or settlement/);
  assert.equal(fixture.observed.turns, 0);
  fixture.cleanup();
});

test("refuses a second turn before reaching authorization and also refuses successful completion", async t => {
  const fixture = scriptedRole(t, async operations => {
    await operations.beforeQaReportTurn();
    await assert.rejects(operations.beforeQaReportTurn(), /allows one turn/);
    operations.qaReportSettled();
    return { done: true };
  });
  await assert.rejects(fixture.dispatch(), /turn or settlement/);
  assert.equal(fixture.observed.turns, 1);
  fixture.cleanup();
});

test("refuses completion even if the model closes the report after a tool failure", async t => {
  const fixture = scriptedRole(t, async operations => {
    await operations.beforeQaReportTurn();
    operations.record({ event: "role-tool-failed" });
    operations.qaReportSettled();
    return { done: true };
  });
  await assert.rejects(fixture.dispatch(), /turn or settlement/);
  assert.deepEqual(fixture.observed.records, ["role-tool-failed"]);
  fixture.cleanup();
});

test("preserves scratch when the model reports completion without confirmed settlement", async t => {
  const fixture = scriptedRole(t, async operations => {
    await operations.beforeQaReportTurn();
    return { done: true };
  });
  await assert.rejects(fixture.dispatch(), /turn or settlement/);
  assert.throws(fixture.cleanup, /ownership remains unresolved/);
  assert.equal(existsSync(fixture.scratch), true);
});

test("refuses completion after current-turn authorization failed", async t => {
  const fixture = scriptedRole(t, async operations => {
    await assert.rejects(operations.beforeQaReportTurn(), /unowned/);
    operations.qaReportSettled();
    return { done: true };
  }, async () => { throw new Error("unowned"); });
  await assert.rejects(fixture.dispatch(), /turn or settlement/);
  assert.equal(fixture.observed.turns, 0);
  fixture.cleanup();
});
