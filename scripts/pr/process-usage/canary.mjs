import childProcess from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./canary-process.mjs", import.meta.url));
const READY_TIMEOUT = 10000;
const SETTLE_TIMEOUT = 4000;

export class CanaryFailure extends Error {}

export async function stopCanary(child) {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  const exited = new Promise(resolve => child.once("exit", () => resolve(true)));
  const wait = () => new Promise(resolve => {
    const timer = setTimeout(resolve, SETTLE_TIMEOUT, false);
    exited.then(() => clearTimeout(timer));
  });
  if (child.connected) child.disconnect();
  else child.kill("SIGKILL");
  if (await Promise.race([exited, wait()])) return true;
  child.kill("SIGKILL");
  return Promise.race([exited, wait()]);
}

export function startCanary(cwd, signal) {
  const child = childProcess.fork(SCRIPT, [], { cwd, execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
  return new Promise((resolve, reject) => {
    let done = false, timer;
    const finish = failure => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      child.off("message", onMessage); child.off("exit", onExit); child.off("error", onExit);
      if (!failure) { resolve(child); return; }
      stopCanary(child).then(() => reject(failure), () => reject(failure));
    };
    const onMessage = value => finish(value?.pid === child.pid ? null : new CanaryFailure("self-check-failed"));
    const onExit = () => finish(new CanaryFailure("self-check-failed"));
    const abort = () => finish(new CanaryFailure("cancelled"));
    child.on("message", onMessage);
    child.once("exit", onExit);
    child.once("error", onExit);
    timer = setTimeout(() => finish(new CanaryFailure("self-check-failed")), READY_TIMEOUT);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}
