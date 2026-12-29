import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expectedArmMajor, matchesArmVersion } from "./runner-policy.mjs";

const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("./runner-policy.mjs", import.meta.url)), ...args], { encoding: "utf8" });

test("the plan selects only the two supported ARM images and emits an explicit matching major", () => {
  for (const [runner, major, version] of [["macos-26", "26", "26.7.3"], ["macos-15", "15", "15.8.3"]]) {
    assert.equal(expectedArmMajor(runner), major);
    assert.equal(matchesArmVersion(runner, major, version), true);
    assert.equal(matchesArmVersion(runner, major, major + ".0"), true);
    const result = cli(runner);
    assert.equal(result.status, 0);
    assert.equal(result.stdout.replace(/\r\n/g, "\n"), `arm_runner=${runner}\narm_os_major=${major}\n`);
    assert.equal(cli("--assert", runner, major, version).status, 0);
  }
});

test("absent, unallowlisted, alias, Intel or malformed runner labels cannot emit a plan", () => {
  assert.equal(cli().status, 1);
  for (const runner of ["", "macos-latest", "macos-26-intel", "macos-15-arm64", "macos-27", "macos-26-xlarge", " macos-26", "__proto__"]) {
    assert.equal(expectedArmMajor(runner), null);
    const result = cli(runner);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(matchesArmVersion(runner, "26", "26.7.3"), false);
  }
});

test("the runtime guard rejects cross-major, missing, invalid or swapped inputs", () => {
  for (const [runner, major, version] of [
    ["macos-26", "26", "15.8.3"], ["macos-15", "15", "26.7.3"],
    ["macos-26", "15", "15.8.3"], ["macos-15", "26", "26.7.3"],
    ["macos-26", "", "26.7.3"], ["macos-26", "26", ""],
    ["macos-26", "26", "26"], ["macos-26", "26", "26.0.0.1"],
    ["macos-26", "26", "26.0\n"], ["macos-26", "26", "260.1"],
  ]) {
    assert.equal(matchesArmVersion(runner, major, version), false);
    assert.equal(cli("--assert", runner, major, version).status, 1);
  }
  assert.equal(matchesArmVersion("macos-26", "26", null), false);
});
