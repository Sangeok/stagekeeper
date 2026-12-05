import assert from "node:assert/strict";
import { describe, it } from "node:test";

import * as connect from "./connect-command";
import { codexMcpCommand, profileLine, saveCommands } from "./connect-command";

const variables = (command: string) => [...new Set(command.match(/HARNESS_[A-Z_]+/g) ?? [])];

describe("connect commands", () => {
  it("offers no owner, project or Codex owner command", () => {
    for (const retired of ["OWNER_TOKEN_VARIABLE", "codexOwnerMcpCommand", "connectCommands", "tokenKind"]) assert.equal(retired in connect, false, retired);
  });

  it("registers the Codex agent connection with an environment reference and refuses credential-bearing URLs", () => {
    assert.equal(codexMcpCommand("https://fixture.test/api/mcp"), "codex mcp add harness --url 'https://fixture.test/api/mcp' --bearer-token-env-var HARNESS_TOKEN");
    assert.equal(codexMcpCommand("https://fixture.test/a'b/$value/`name"), "codex mcp add harness --url 'https://fixture.test/a%27b/$value/%60name' --bearer-token-env-var HARNESS_TOKEN");
    for (const url of ["file:///tmp/mcp", "https://user:secret@fixture.test/api/mcp", "https://fixture.test/api/mcp?token=secret", "https://fixture.test/api/mcp#secret"]) {
      assert.throws(() => codexMcpCommand(url), /Invalid MCP URL/);
    }
  });
});

describe("saveCommands", () => {
  it("gives one line per Windows shell that persists HARNESS_TOKEN and sets it in this shell too", () => {
    const commands = saveCommands();
    assert.deepEqual(commands.map((c) => c.kind), ["powershell", "gitbash"]);
    assert.ok(commands[0]!.command.includes('[Environment]::SetEnvironmentVariable("HARNESS_TOKEN", $p, "User")'));
    assert.ok(commands[0]!.command.endsWith("$env:HARNESS_TOKEN = $p"));
    assert.ok(commands[1]!.command.includes('setx HARNESS_TOKEN "$t"'));
    assert.ok(commands[1]!.command.includes('export HARNESS_TOKEN="$t"'));
    for (const entry of commands) assert.deepEqual(variables(entry.command), ["HARNESS_TOKEN"], entry.kind);
  });

  it("asks for the token instead of carrying it", () => {
    const [powershell, gitbash] = saveCommands();
    assert.match(powershell!.command, /Read-Host "HARNESS_TOKEN" -AsSecureString/);
    assert.match(gitbash!.command, /^read -rsp /);
    assert.match(gitbash!.command, /; unset t$/);
    for (const entry of saveCommands()) assert.doesNotMatch(entry.command, /h[sou]_/);
  });

  it("gives the profile line for macOS and Linux, with the token inlined — it goes into a file, not a prompt", () => {
    assert.equal(profileLine("hu_abc"), 'export HARNESS_TOKEN="hu_abc"');
    assert.deepEqual(variables(profileLine("hu_abc")), ["HARNESS_TOKEN"]);
  });
});
