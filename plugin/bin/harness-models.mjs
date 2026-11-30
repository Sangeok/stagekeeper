#!/usr/bin/env node
import { parseArgs } from "node:util";
import { syncModelCatalog } from "../runtime/model-catalog.mjs";

try {
  const { values } = parseArgs({ options: { root: { type: "string" }, server: { type: "string" }, client: { type: "string" } } });
  console.log(JSON.stringify(await syncModelCatalog(values)));
} catch {
  console.error("Model discovery or publication failed. Check the selected client and project connection.");
  process.exitCode = 1;
}
