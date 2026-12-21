import assert from "node:assert/strict";
import { it } from "node:test";
import { createAutomaticOperationsCheck } from "./automatic-check";

const target = { database: "stagekeeper_test_suite", host: "127.0.0.1:53131", origin: "http://127.0.0.1:53131", port: 5432 };

it("coalesces simultaneous and subsequent checks within each process and database minute", async () => {
  let now = 59_999;
  let checks = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const check = async () => { checks++; await gate; };
  const first = createAutomaticOperationsCheck(check, () => now);
  const second = createAutomaticOperationsCheck(check, () => now);
  const running = first("one", target);
  await Promise.all([first("one", target), second("one", target)]);
  assert.equal(checks, 1);
  now = 60_000;
  await second("one", target);
  assert.equal(checks, 1);
  const anotherDatabase = second("two", target);
  assert.equal(checks, 2);
  release();
  await Promise.all([running, anotherDatabase]);

  await Promise.all([first("one", target), second("one", target), second("two", target)]);
  assert.equal(checks, 3);
  now = 59_999;
  await second("one", target);
  assert.equal(checks, 3);
});

it("applies a failed attempt to the same minute and retries in the next minute", async () => {
  let now = 119_999;
  let checks = 0;
  const automatic = createAutomaticOperationsCheck(async () => {
    if (++checks === 1) throw new Error("synthetic failure");
  }, () => now);

  await assert.rejects(automatic("failed", target), /synthetic failure/);
  await Promise.all([automatic("failed", target), automatic("failed", target)]);
  assert.equal(checks, 1);
  now = 120_000;
  await automatic("failed", target);
  assert.equal(checks, 2);
  await automatic("failed", target);
  assert.equal(checks, 2);
});
