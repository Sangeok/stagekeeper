import test from "node:test";
import assert from "node:assert/strict";
import { claim, record, retry, update } from "./github.mjs";
import { fakeGitHub } from "./fake-github.mjs";

const REPO = "owner/watch";
retry.wait = async () => {};

const busyBranch = (fake, busy) => {
  let left = busy;
  return async (method, route, body, options) => {
    if (method === "PUT" && left > 0) {
      left -= 1;
      fake.calls.push({ method, route, body });
      return { conflict: true, status: 409 };
    }
    return fake.api(method, route, body, options);
  };
};

test("an event is written after the branch was busy", async () => {
  const fake = fakeGitHub();
  const file = await record(busyBranch(fake, 3), REPO, "result", { pr: "7" }, new Date("2026-12-15T06:48:58Z"));
  assert.equal(fake.json(`${REPO}:${file}`).pr, "7");
});

test("an event can be written on the final configured attempt", async () => {
  const fake = fakeGitHub();
  const file = await record(busyBranch(fake, retry.attempts - 1), REPO, "result", { pr: "7" });
  assert.equal(fake.json(`${REPO}:${file}`).pr, "7");
  assert.equal(fake.sent("PUT", /\/records\/events\//).length, retry.attempts);
});

test("an event that cannot be written in all attempts stops the run", async () => {
  const fake = fakeGitHub();
  await assert.rejects(record(busyBranch(fake, retry.attempts), REPO, "result", {}), /answered 409/);
  assert.equal(fake.sent("PUT", /\/records\/events\//).length, retry.attempts);
  assert.equal(fake.store.size, 0);
});

test("a claim waits out a busy branch and still sees an earlier claim", async () => {
  const fake = fakeGitHub();
  assert.equal(await claim(busyBranch(fake, 2), REPO, "records/requests/1.json", { pr: "7" }), true);
  assert.equal(await claim(busyBranch(fake, 2), REPO, "records/requests/1.json", { pr: "7" }), false);
});

test("an update reads again when another run changed the file", async () => {
  const fake = fakeGitHub({ files: { [`${REPO}:records/usage.json`]: JSON.stringify({ count: 1 }) } });
  let raced = false;
  const api = async (method, route, body, options) => {
    if (method === "PUT" && !raced) {
      raced = true;
      fake.store.set(`${REPO}:records/usage.json`, JSON.stringify({ count: 2 }));
    }
    return fake.api(method, route, body, options);
  };
  const next = await update(api, REPO, "records/usage.json", usage => ({ count: usage.count + 1 }), "count");
  assert.deepEqual(next, { count: 3 });
  assert.deepEqual(fake.json(`${REPO}:records/usage.json`), { count: 3 });
});
