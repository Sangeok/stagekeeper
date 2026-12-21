import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { createMacosCommands, macosCommandTool } from "./macos-commands.mjs";
import { createRoleCommands, isRoleCommandInputReason, ROLE_COMMAND_DEFAULT_TIMEOUT_MS, RoleCommandInputError, roleCommandInputReason, roleCommandLengthGuidance, roleCommandTimeGuidance, roleCommandTool } from "./role-commands.mjs";

const unusedFiles = { tools: [], call: () => { throw new Error("file tools are not used"); }, close: () => {} };

it("states a 60000 ms default and the 100 through 300000 ms range the same way in both tool schemas, the role guidance and the Windows helper", () => {
  assert.equal(ROLE_COMMAND_DEFAULT_TIMEOUT_MS, 60000);
  for (const tool of [roleCommandTool, macosCommandTool]) {
    const { minimum, maximum, description } = tool.inputSchema.properties.timeoutMs;
    assert.deepEqual([minimum, maximum], [100, 300000]);
    assert.equal(description, roleCommandTimeGuidance);
  }
  assert.match(roleCommandTimeGuidance, /defaults to 60000 and may be 100\.\.300000\./);
  assert.match(roleCommandTimeGuidance, /only for a build or test run known to need it/);

  const helper = readFileSync(new URL("./windows/RoleProcess.cs", import.meta.url), "utf8");
  const bounds = [...helper.matchAll(/timeoutMs < (\d+) \|\| timeoutMs > (\d+)/g)].map(match => [Number(match[1]), Number(match[2])]);
  assert.deepEqual(bounds, [[100, 300000]]);
});

it("accepts 100 through 300000 ms and refuses any other command time on both backends before preparing a snapshot", async () => {
  const backends = [
    await createRoleCommands({ root: "", agent: "plan-verifier", runtime: {}, fileBroker: unusedFiles }),
    await createMacosCommands({ root: "", agent: "plan-verifier", runtime: {}, fileBroker: unusedFiles }),
  ];
  const stopped = AbortSignal.abort();
  try {
    for (const backend of backends) {
      for (const timeoutMs of [100, 300000]) {
        await assert.rejects(backend.call("role_command_exec", { command: "node check.cjs", timeoutMs }, stopped), { name: "AbortError" }, `timeoutMs ${timeoutMs}`);
      }
      for (const timeoutMs of [99, 300001, 1.5, "60000"]) {
        await assert.rejects(backend.call("role_command_exec", { command: "node check.cjs", timeoutMs }, stopped),
          error => error instanceof RoleCommandInputError && /100 through 300000/.test(error.message), `timeoutMs ${JSON.stringify(timeoutMs)}`);
      }
    }
  } finally {
    for (const backend of backends) await backend.close();
  }
});

it("reports the first failed input check with a fixed reason on both backends", async () => {
  const command = "node check.cjs", stopped = AbortSignal.abort();
  const options = { root: "", agent: "plan-verifier", runtime: {}, fileBroker: unusedFiles };
  const invalid = [
    [undefined, "arguments-type"], [null, "arguments-type"], ["command", "arguments-type"], [[command], "arguments-type"],
    [{ unauthorized: true }, "unexpected-field"], [{}, "command-missing"], [{ command: null }, "command-type"],
    [{ command: undefined }, "command-type"], [{ command: "" }, "command-empty"], [{ command: " ".repeat(4097) }, "command-empty"],
    [{ command: "x".repeat(4096) + "\0" }, "command-too-long"], [{ command: "x\0" }, "command-nul"],
    [{ command, cwd: 123, timeoutMs: 99 }, "cwd-format"], [{ command, cwd: "src/../other" }, "cwd-format"],
    [{ command, timeoutMs: 99 }, "timeout-invalid"], [{ command, timeoutMs: 300001 }, "timeout-invalid"],
  ];
  const valid = [{ command, cwd: null, timeoutMs: null }, { command, cwd: "." }, { command, cwd: "" }, { command },
    { command: "한".repeat(4096) }, { command: "🙂".repeat(2048) }];
  for (const createBackend of [createRoleCommands, createMacosCommands]) {
    const backend = await createBackend(options);
    try {
      for (const [args, reason] of invalid) {
        await assert.rejects(backend.call("role_command_exec", args, stopped),
          error => error instanceof RoleCommandInputError && roleCommandInputReason(error) === reason);
        assert.equal(isRoleCommandInputReason(reason), true);
      }
      for (const args of valid) await assert.rejects(backend.call("role_command_exec", args, stopped), { name: "AbortError" });
      const invalidCwd = createBackend === createRoleCommands ? "src:stream" : "src\\nested";
      await assert.rejects(backend.call("role_command_exec", { command, cwd: invalidCwd }, stopped),
        error => roleCommandInputReason(error) === "cwd-format");
    } finally { await backend.close(); }
  }
  assert.equal(isRoleCommandInputReason("cwd-not-directory"), true);
  const forged = Object.assign(new Error("command-too-long"), { name: "RoleCommandInputError", commandInputReason: "command-too-long" });
  assert.equal(roleCommandInputReason(forged), null);
  assert.equal(roleCommandInputReason(Object.create(RoleCommandInputError.prototype)), null);
  assert.equal(roleCommandInputReason(new RoleCommandInputError("invalid", "arbitrary reason")), null);
  assert.equal(isRoleCommandInputReason("arbitrary reason"), false);
  assert.equal(isRoleCommandInputReason(["command-too-long"]), false);
});

it("advertises the UTF-16 command limit and copied scratch workflow in both tool inventories", () => {
  for (const tool of [roleCommandTool, macosCommandTool]) {
    assert.equal(tool.inputSchema.properties.command.maxLength, 4096);
    assert.equal(tool.inputSchema.properties.command.description, roleCommandLengthGuidance);
    assert.ok(tool.description.includes(roleCommandLengthGuidance));
  }
  assert.match(roleCommandLengthGuidance, /4096 UTF-16 code units/);
  assert.match(roleCommandLengthGuidance, /role_file_write.+short Node command.+STAGEKEEPER_ROLE_SCRATCH/);
  assert.match(roleCommandLengthGuidance, /Original absolute repository paths are unavailable to commands/);
});

it("keeps command refusals and terminal policy decisions intact when the resident diagnostic sink fails", async t => {
  const backend = await createMacosCommands({ root: "", agent: "main-loop", runtime: {}, fileBroker: unusedFiles });
  const records = [];
  const fault = Object.assign(new Error("PRIVATE_DIAGNOSTIC_BODY hu_PRIVATE_TOKEN"), { commandInputReason: "command-too-long" });
  let terminalRefusals = 0;
  const bridge = await createMainLoopBridge({ ...backend, call(name, args) {
    if (args?.command === "success") return { status: "exited", exitCode: 0 };
    if (args?.command === "terminal-refusal") throw fault;
    return backend.call(name, args);
  } }, new AbortController().signal, event => {
    records.push(event);
    if (event.reason === "invalid-input") throw new Error("diagnostic unavailable");
    return Promise.reject(new Error("diagnostic unavailable"));
  }, () => { terminalRefusals++; });
  t.after(async () => { await bridge.close(); await backend.close(); });
  const call = command => fetch(bridge.url, { method: "POST", body: JSON.stringify({
    jsonrpc: "2.0", id: "PRIVATE_REQUEST", method: "tools/call", params: { name: "role_command_exec", arguments: { command } },
  }) }).then(response => response.json());

  assert.equal((await call("PRIVATE_COMMAND".repeat(300))).error.code, -32602);
  assert.deepEqual(records.at(-1), { event: "tool-refused", name: "role_command_exec", rpcCode: -32602, reason: "invalid-input", commandInputReason: "command-too-long" });
  assert.equal(terminalRefusals, 0);
  assert.deepEqual(JSON.parse((await call("success")).result.content[0].text), { status: "exited", exitCode: 0 });
  assert.equal((await call("terminal-refusal")).error.code, -32000);
  assert.deepEqual(records.at(-1), { event: "tool-refused", name: "role_command_exec", rpcCode: -32000, reason: "unclassified" });
  assert.equal(terminalRefusals, 1);
  assert.equal((await call("success")).error.code, -32000);
  assert.doesNotMatch(JSON.stringify(records), /PRIVATE_|hu_PRIVATE/);
});
