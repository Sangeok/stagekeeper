import assert from "node:assert/strict";
import test from "node:test";
import { admit, dueFromBacklog, enqueue, kstDay } from "./limit.mjs";

test("the day turns at midnight in Korea", () => {
  assert.equal(kstDay(new Date("2026-12-10T14:59:59Z")), "2026-12-10");
  assert.equal(kstDay(new Date("2026-12-10T15:00:00Z")), "2026-12-11");
});

test("three runs a day are admitted and the fourth waits for the next day", () => {
  const now = new Date("2026-12-10T03:00:00Z");
  let usage = null;
  const answers = [];
  for (let run = 0; run < 4; run += 1) {
    const verdict = admit(usage, now);
    answers.push(verdict.allowed);
    usage = verdict.next;
  }

  assert.deepEqual(answers, [true, true, true, false]);
  assert.deepEqual(usage, { day: "2026-12-10", count: 3 });
  assert.equal(admit(usage, new Date("2026-12-10T15:00:00Z")).allowed, true);
});

test("the backlog runs the oldest open pull requests at their latest head, up to what is left today", () => {
  const backlog = [
    { pr: 3, sha: "old3", queuedAt: "2026-12-10T05:00:00Z" },
    { pr: 1, sha: "old1", queuedAt: "2026-12-10T01:00:00Z" },
    { pr: 2, sha: "old2", queuedAt: "2026-12-10T02:00:00Z" },
    { pr: 4, sha: "old4", queuedAt: "2026-12-10T00:00:00Z" },
  ];
  const heads = new Map([[1, "new1"], [2, "new2"], [3, "new3"]]);
  const now = new Date("2026-12-11T00:00:00Z");

  assert.deepEqual(dueFromBacklog({ backlog, heads, usage: { day: "2026-12-11", count: 1 }, now }), [{ pr: 1, sha: "new1" }, { pr: 2, sha: "new2" }]);
  assert.deepEqual(dueFromBacklog({ backlog, heads, usage: { day: "2026-12-11", count: 3 }, now }), []);
});

test("queueing a pull request again keeps its first place", () => {
  const backlog = enqueue([{ pr: 1, sha: "a", queuedAt: "2026-12-10T01:00:00Z" }], { pr: 1, sha: "b", queuedAt: "2026-12-10T09:00:00Z" });

  assert.deepEqual(backlog, [{ pr: 1, sha: "b", queuedAt: "2026-12-10T01:00:00Z" }]);
});
