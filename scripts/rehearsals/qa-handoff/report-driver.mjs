import { isDeepStrictEqual } from "node:util";
import { qaAgent, requireFact } from "./fixture.mjs";

function readEvidence(text) {
  const match = /\n```json\n([\s\S]+)\n```\s*$/.exec(text);
  requireFact(match, "Synthetic artifact lacks structured QA evidence");
  return JSON.parse(match[1]);
}

export async function submitScriptedReport(installed, input, files, session, dispatch, operations, fixture) {
  const { assertCommitHandoff, createRoleFiles, listTools, roleBridge } = installed;
  const handoff = dispatch.commitHandoff;
  assertCommitHandoff(input.binding.root, dispatch);
  const broker = createRoleFiles({ ":root": "deny", [handoff.absolutePath]: "read" }, qaAgent);
  let bridge;
  let closed = false;
  let expectedRefusal = null;
  try {
    bridge = await roleBridge(input, files, session, { ...dispatch, project: input.config.project.slug },
      { ...operations, listTools, record: event => operations.record(event, expectedRefusal) }, broker);
    let sequence = 0;
    const rpc = async (method, params) => {
      const id = ++sequence;
      const response = await fetch(bridge.url, { method: "POST", redirect: "error",
        signal: AbortSignal.any([operations.signal, AbortSignal.timeout(15000)]), body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
      requireFact(response.ok, "Synthetic role HTTP transport failed");
      const reply = await response.json();
      requireFact(reply.id === id && reply.jsonrpc === "2.0", "Synthetic role response identity differs");
      return reply;
    };
    const tool = async (name, args = {}, refuse = false) => {
      expectedRefusal = refuse;
      try {
        const reply = await rpc("tools/call", { name, arguments: args });
        const rejected = Boolean(reply.error || reply.result?.isError);
        requireFact(rejected === refuse, refuse ? "Synthetic role accepted a negative control" : "Synthetic role refused a valid request");
        return refuse ? undefined : JSON.parse(reply.result.content[0].text);
      } finally {
        expectedRefusal = null;
      }
    };
    const inventory = await rpc("tools/list", {});
    requireFact(isDeepStrictEqual(inventory.result.tools.map(({ name }) => name).sort(), [
      "agent_next", "backlog_get", "board_get", "report_submit", "role_file_list", "role_file_read", "role_file_search", "role_file_write",
    ]), "Synthetic QA role acquired an unexpected tool");
    const schema = inventory.result.tools.find(({ name }) => name === "agent_next").inputSchema;
    requireFact(schema.type === "object" && schema.additionalProperties === false
      && isDeepStrictEqual(Object.keys(schema.properties ?? {}).sort(), ["note", "outcome", "receipt"])
      && isDeepStrictEqual(schema.dependentRequired, { outcome: ["receipt"], receipt: ["outcome"], note: ["outcome", "receipt"] }),
    "Synthetic QA role acquired an unexpected agent_next input schema");
    await operations.beforeQaReportTurn();
    await tool("report_submit", { qa: fixture.evidence }, true);
    const step = await tool("agent_next");
    requireFact(step.step === fixture.step && isDeepStrictEqual(step.receipt, fixture.receipt.receipt), "Synthetic role was given a different report step");
    const explicit = await tool("agent_next", { installation: input.installation });
    requireFact(explicit.step === step.step && isDeepStrictEqual(explicit.receipt, step.receipt), "Synthetic role was given a different report step with matching installation");
    await tool("agent_next", { installation: { ...input.installation, releaseId: "synthetic-wrong-release" } }, true);
    await tool("role_file_write", { path: handoff.absolutePath, expectedHash: handoff.contentHash, content: "Forbidden fixture edit" }, true);
    await tool("agent_next", { entry: { ...dispatch.entry, entryId: "synthetic-wrong-entry" } }, true);
    await tool("report_submit", { qa: fixture.evidence, path: "docs/agents/qa-verifier/wrong.md" }, true);
    await tool("report_submit", { qa: fixture.evidence, runId: "synthetic-wrong-run" }, true);
    await tool("report_submit", { qa: { ...fixture.evidence, targetCommit: handoff.commit } }, true);
    const file = await tool("role_file_read", { path: handoff.absolutePath });
    const qa = readEvidence(file.text);
    requireFact(file.hash === handoff.contentHash && isDeepStrictEqual(qa, fixture.evidence), "Synthetic role read different artifact evidence");
    const submitted = await tool("report_submit", { qa });
    requireFact(submitted.agentRunId === dispatch.agentRunId, "Synthetic role submitted a different run");
    await tool("report_submit", { qa }, true);
    await tool("agent_next", { outcome: "ok", receipt: { ...step.receipt, revision: step.receipt.revision - 1 } }, true);
    const terminal = await tool("agent_next", { outcome: "ok", receipt: step.receipt });
    requireFact(terminal.done === true && terminal.agentRunId === dispatch.agentRunId && isDeepStrictEqual(terminal.entry, dispatch.entry),
      "Synthetic role did not close its own report");
    await tool("agent_next", { outcome: "ok", receipt: step.receipt }, true);
    return { event: "done", ...bridge.result() };
  } finally {
    try {
      if (bridge) await bridge.close();
      else await broker.close();
      closed = true;
    } finally {
      if (!closed) throw Object.assign(new Error("Synthetic role bridge cleanup was not confirmed"), { cleanupFailed: true });
      operations.qaReportSettled();
    }
  }
}
