import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { startControl, TOKEN_VARIABLE } from "./control.mjs";
import { RUN_MARKER, writeJson } from "./run-files.mjs";

const require = createRequire(import.meta.url);
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const runId = process.argv.find(arg => arg.startsWith(RUN_MARKER))?.slice(RUN_MARKER.length);
const token = process.env[TOKEN_VARIABLE];
const env = { ...process.env };
delete env[TOKEN_VARIABLE];
const next = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(option("port"))], { env, stdio: "inherit", windowsHide: true });
const exited = new Promise(resolve => next.once("exit", resolve));
const stop = async () => {
  next.kill("SIGTERM");
  const timer = setTimeout(() => next.kill("SIGKILL"), 10_000);
  await exited;
  clearTimeout(timer);
};
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => next.kill(signal));
exited.then(code => process.exit(code ?? 1));
const control = await startControl({ runId, token, stop });
writeJson(option("ready"), { pid: process.pid, control });
