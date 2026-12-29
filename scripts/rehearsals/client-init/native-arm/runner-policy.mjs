import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ARM_RUNNERS = Object.freeze({
  "macos-26": "26",
  "macos-15": "15",
});

export function expectedArmMajor(runner) {
  return typeof runner === "string" && Object.hasOwn(ARM_RUNNERS, runner) ? ARM_RUNNERS[runner] : null;
}

export function matchesArmVersion(runner, major, osVersion) {
  const expected = expectedArmMajor(runner);
  if (expected === null || major !== expected || typeof osVersion !== "string") return false;
  const match = /^(\d+)\.\d+(?:\.\d+)?$/.exec(osVersion);
  return match?.[0] === osVersion && match[1] === expected;
}

function main(args) {
  if (args.length === 1) {
    const [runner] = args;
    const major = expectedArmMajor(runner);
    if (major !== null) {
      console.log(`arm_runner=${runner}\narm_os_major=${major}`);
      return 0;
    }
  } else if (args.length === 4 && args[0] === "--assert" && matchesArmVersion(...args.slice(1))) {
    return 0;
  }
  console.error("Invalid Apple Silicon runner selection or observed macOS version.");
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
