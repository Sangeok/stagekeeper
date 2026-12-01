#!/usr/bin/env node
import { parseArgs } from "node:util";
import { syncModelCatalog } from "../runtime/model-catalog.mjs";

try {
  const { values } = parseArgs({ options: { root: { type: "string" }, server: { type: "string" }, client: { type: "string" }, "check-api-login": { type: "boolean" } } });
  console.log(JSON.stringify(await syncModelCatalog(values)));
} catch (error) {
  console.error(error.code === "codex-api-login-required" ? error.code : "Model discovery or publication failed. Check the selected client and project connection.");
  process.exitCode = 1;
}
