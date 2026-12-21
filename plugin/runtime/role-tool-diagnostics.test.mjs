import assert from "node:assert/strict";
import { it } from "node:test";
import { writeManagedDiagnostic } from "./managed-diagnostics.mjs";
import { RoleCommandInputError } from "./role-commands.mjs";
import { roleToolDiagnostic } from "./role-tool-diagnostics.mjs";

it("attaches the fixed command input reason only to the command failure", () => {
  const error = new RoleCommandInputError("PRIVATE_COMMAND_CANARY", "command-too-long");
  const base = { event: "role-tool-failed", agent: "plan-verifier", tool: "role_command_exec", reason: "invalid-input", systemCode: null };
  assert.deepEqual(roleToolDiagnostic("plan-verifier", "role_command_exec", error), { ...base, commandInputReason: "command-too-long" });
  assert.deepEqual(roleToolDiagnostic("plan-verifier", "role_file_read", error), { ...base, tool: "role_file_read" });
  assert.deepEqual(roleToolDiagnostic("plan-verifier", "role_command_exec", new RoleCommandInputError("command-too-long")), base);
  const imitation = Object.assign(new Error("PRIVATE_COMMAND_CANARY"), { commandInputReason: "command-too-long" });
  assert.deepEqual(roleToolDiagnostic("plan-verifier", "role_command_exec", imitation), { ...base, reason: "unclassified" });
});

it("prints only registered role command fields once in the managed diagnostic output", t => {
  const stderr = t.mock.method(process.stderr, "write", () => true);
  const command = { event: "role-tool-failed", agent: "plan-verifier", tool: "role_command_exec", reason: "invalid-input", systemCode: null,
    commandInputReason: "unexpected-field" };
  const directory = { ...command, reason: "unclassified", commandInputReason: "cwd-not-directory" };
  writeManagedDiagnostic({ ...command, arguments: { PRIVATE_ARGUMENT: "hu_PRIVATE_TOKEN" }, error: "PRIVATE_EXCEPTION", path: "PRIVATE_PATH" });
  writeManagedDiagnostic({ ...directory, systemCode: "PRIVATE_CODE" });
  for (const invalid of [
    { agent: "PRIVATE_AGENT" }, { agent: { toString: () => "plan-verifier", name: "PRIVATE_AGENT" } },
    { tool: "role_file_read" }, { tool: "PRIVATE_TOOL" }, { reason: "PRIVATE_REASON" }, { reason: "unclassified" },
    { commandInputReason: "PRIVATE_COMMAND" }, { commandInputReason: undefined },
  ]) writeManagedDiagnostic({ ...command, ...invalid });
  assert.deepEqual(stderr.mock.calls.map(call => JSON.parse(call.arguments[0])), [command, directory]);
});
