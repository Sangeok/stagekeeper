import fs from "node:fs";
import path from "node:path";

const patterns = ["packages/shared/**/*.test.mjs", "packages/app-core/**/*.test.mjs", "plugin/bin/*.test.mjs", "plugin/runtime/**/*.test.mjs"];
const target = "plugin/bin/harness-background.test.mjs";
const files = fs.globSync(patterns, { exclude: name => path.basename(String(name)) === "node_modules" })
  .map(file => file.split(path.sep).join("/"))
  .sort();
const end = files.indexOf(target);
if (end < 0) throw new Error(`${target} is not in the product suite`);
process.stdout.write(`${files.slice(0, end + 1).join("\n")}\n`);
