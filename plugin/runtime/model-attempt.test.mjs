import { createClaudeToolEvidence } from "./claude-tool-evidence.mjs";
import assert from "node:assert/strict";
import { it } from "node:test";
import { sendModelWrite } from "./model-attempt.mjs";
import { McpDomainError } from "./mcp-client.mjs";

it("recovers a lost reply using the original write and clears its pending state after acknowledgement", async () => {
  let sends = 0, pending = true;
  const result = await sendModelWrite(async () => {
    if (++sends === 1) throw new Error("Response lost");
    return { key: "ITEM-01" };
  }, () => { pending = false; }, () => true);
  assert.deepEqual(result, { key: "ITEM-01" });
  assert.equal(sends, 2) ;
  assert.equal(pending, false);
});

it("preserves uncertainty when access is revoked before the lost reply can be recovered", async () => {
  let sends = 0, pending = true;
  await assert.rejects(sendModelWrite(async () => {
    if (++sends === 1) throw new Error("Response lost");
    throw new McpDomainError({ error: "Access revoked" });
  }, () => { pending = false; }, () => true), McpDomainError);
  assert.equal(pending, true) ;
  assert.equal(sends, 2);
});

it("settles a direct refusal and never retransmits after cancellation", async () => {
  let clears = 0, sends = 0;
  await assert.rejects(sendModelWrite(async () => { throw new McpDomainError({ error: "Refused" }); },
    () => { clears++; }, () => true), McpDomainError);
  await assert.rejects(sendModelWrite(async () => { sends++; throw new Error("Stopped"); },
    () => { clears++; }, () => false), /Stopped/);
  assert.equal(clears, 1);
  assert.equal(sends, 1);
});

it("matches an early Claude tool request only to its stream evidence and consumes it once", async () => {
  const evidence = createClaudeToolEvidence();
  const first = evidence.consume("one", "tool", { key: "A" });
  evidence.announce("one", "tool", { key: "A" });
  await first;
  assert.throws(() => evidence.announce("one", "tool", { key: "A" }));
  await assert.rejects(evidence.consume("one", "tool", { key: "A" }));
  evidence.announce("two", "tool", { key: "A" });
  await assert.rejects(evidence.consume("two", "tool", { key: "B" }));
  const stopped = evidence.consume("three", "tool", {});
  evidence.close();
  await assert.rejects(stopped);
  assert.throws(() => evidence.announce("three", "tool", {}));
});
