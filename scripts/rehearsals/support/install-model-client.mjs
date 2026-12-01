import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export function installFixtureClient(directory, scenario = null) {
  const source = new URL("./model-client-fixture.mjs", import.meta.url).href;
  const wrapper = `#!/usr/bin/env node
if (process.argv.includes("--version")) { console.log("codex-cli 1.0.0"); }
else { process.argv.splice(2, 0, "codex", ${JSON.stringify(scenario ?? "standard")}); import(${JSON.stringify(source)}); }
`;
  mkdirSync(directory);
  if (process.platform === "win32") {
    const packageRoot = path.join(directory, "node_modules/@openai/codex");
    mkdirSync(path.join(packageRoot, "bin"), { recursive: true });
    writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({ name: "@openai/codex", bin: { codex: "bin/codex.js" } }));
    writeFileSync(path.join(packageRoot, "bin/codex.js"), wrapper);
    writeFileSync(path.join(directory, "codex.cmd"), '@node "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  } else {
    const entry = path.join(directory, "fixture.mjs");
    writeFileSync(entry, wrapper);
    const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
    writeFileSync(path.join(directory, "codex"), "#!/bin/sh\nexec " + quote(process.execPath) + " " + quote(entry) + ' "$@"\n', { mode: 0o755 });
  }
}
