import assert from "node:assert/strict";
import { it } from "node:test";
import { renderClaudeRole } from "./claude-agent.mjs";

const role = tools => `---\nname: plan-verifier\ndescription: Verifies plans.\n${tools === null ? "" : `tools: ${tools}\n`}---\nUse mcp__harness__agent_next.\n`;

it("renders a role that lists its tools the same way as before", () => {
  assert.equal(renderClaudeRole(role("Read, Glob, mcp__harness__agent_next"), "plan-verifier"), role("Read, Write, Glob, mcp__harness__agent_next")) ;
  assert.equal(renderClaudeRole(role("Read, Write, mcp__harness__agent_next"), "plan-verifier"), role("Read, Write, mcp__harness__agent_next"));
  assert.equal(renderClaudeRole(role("Read, Bash, mcp__harness__agent_next"), "dev"), role("Read, Bash, mcp__harness__agent_next"));
});

it("refuses a role that has no tools line, inherits every tool or reaches the approval server", () => {
  for (const tools of [null, "", "*", "Read, *", "mcp__*", "Read, mcp__harness_owner__gate_approve", "mcp__harness_owner"]) {
    assert.throws(() => renderClaudeRole(role(tools), "dev"), { message: "Claude role dev must list its tools without the approval server" }, String(tools));
  }
  assert.throws(() => renderClaudeRole("---\nname: pm\ndescription: Picks work.\n---\ntools: Read\n", "pm"),
    { message: "Claude role pm must list its tools without the approval server" });
  assert.throws(() => renderClaudeRole("tools: Read\nNo front matter.\n", "pm"), { message: "Claude role pm must list its tools without the approval server" });
});
