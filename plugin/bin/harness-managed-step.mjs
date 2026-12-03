#!/usr/bin/env node
import { createStepDiagnostics, managedWait, writeManagedDiagnostic } from "../runtime/managed-diagnostics.mjs";
import { parseArgs } from "node:util";
import { gitRoot, stateFiles, checkSession } from "../runtime/local-session.mjs";
import { modelCaller } from "../runtime/runner-client.mjs";
import { connectionInput, callTool } from "../runtime/mcp-client.mjs";
import { recoverModelAttempts } from "../runtime/model-attempt.mjs";
import { runManagedPipelineStep } from "../runtime/managed-main-loop.mjs";

let dispatchStarted = false;
const startup = createStepDiagnostics(null, writeManagedDiagnostic).attempt("main-loop", null);

async function main() {
  const { values } = parseArgs({ options: Object.fromEntries(["root","server","session","key","client"].map(name => [name, { type: "string" }])) });
  if (!["codex","claude"].includes(values.client) || !values.session) throw new Error("Choose an owned session and its client.");
  const location = gitRoot(values.root ?? ".");
  const files = stateFiles(location.directory), input = connectionInput(location.root, values);
  startup.update("session-check");
  const session = await checkSession(files, values.session, input.binding);
  if (session.event !== "owned" || session.lifecycle !== "active" || session.client !== values.client) throw new Error("Session ownership changed.");
  input.modelCaller = modelCaller(values.session, session.client, session.mode === "resident" ? "resident" : "foreground");
  await recoverModelAttempts(input, files);
  const ready = next => next?.modelTarget && (["dispatch", "accept"].includes(next.action) || (session.policy.commit && next.action === "wait" && next.on === "handoff" && next.resume));
  startup.update("server-advice");
  const view = await callTool(input, "pipeline_next", values.key ? { key: values.key } : {});
  const next = values.key ? view : view.items.find(ready)
    ?? (session.policy.propose ? view.head : null);
  if (!ready(next)) {
    const waiting = (next?.modelTarget || values.key ? next : view.items.find(item => item.action === "wait") ?? next);
    writeManagedDiagnostic(managedWait(waiting));
    console.log(JSON.stringify({ event: "waiting", reason: waiting?.reason ?? "No managed step is ready." }));
    return;
  }
  dispatchStarted = true;
  const result = await runManagedPipelineStep(input, files, values.session, next.modelTarget, undefined, event => {
    writeManagedDiagnostic(event);
    if (event.event === "tool-refused") process.stderr.write(JSON.stringify(event) + "\n");
  });
  console.log(JSON.stringify({ event: "model-step", runId: next.modelTarget.entry.runId, model: result.model }));
}

main().catch(error => {
  if (!dispatchStarted) { startup.fail(error); startup.finish("failed"); }
  console.error(error.message);
  process.exitCode = 1;
});
