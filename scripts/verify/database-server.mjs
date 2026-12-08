import { startPrismaDevServer } from "@prisma/dev";
import { startControl, TOKEN_VARIABLE } from "./control.mjs";
import { RUN_MARKER, writeJson } from "./run-files.mjs";
import { startSerialProxy } from "./serial-proxy.mjs";

const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const runId = process.argv.find(arg => arg.startsWith(RUN_MARKER))?.slice(RUN_MARKER.length);
const ports = JSON.parse(option("ports") ?? "{}");
const server = await startPrismaDevServer({ name: `stagekeeper-verify-${runId}`, persistenceMode: "stateless", ...ports });
const proxy = await startSerialProxy(server.database.connectionString);
const stop = () => proxy.close().then(() => server.close());
const control = await startControl({ runId, token: process.env[TOKEN_VARIABLE], stop });
let closing;
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {
  closing ??= stop().finally(() => process.exit(0));
});
writeJson(option("ready"), { pid: process.pid, control, url: proxy.url });
