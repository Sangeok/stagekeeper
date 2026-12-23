import assert from "node:assert/strict";
import { it } from "node:test";
import { makeRecordTokenUsage } from "./usage-recorder";
import { tryRecordTokenUsage } from "./usage-recorder";

it("records user token use as an atomic, non-revoked, 60-second monotonic update without secrets", async () => {
  const calls: unknown[] = [];
  const record = makeRecordTokenUsage({ userToken: { updateMany: async (args: unknown) => { calls.push(args); return { count: 1 }; } } });
  const at = new Date("2026-10-02T03:04:05.678Z");
  await record("internal-id", at);
  assert.deepEqual(calls, [{
    where: { id: "internal-id", revokedAt: null, user: { restrictedAt: null }, AND: [
      { OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] },
      { OR: [{ lastUsedAt: null }, { lastUsedAt: { lte: new Date("2026-10-02T03:03:05.678Z") } }] },
    ] },
    data: { lastUsedAt: at },
  }]);
});

it("awaits delayed failure, emits only fixed diagnostics, and survives logger failure", async () => {
  const original = console.warn;
  const diagnostics: unknown[][] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let settled = false;
  try {
    console.warn = (...args: unknown[]) => { diagnostics.push(args); };
    const pending = tryRecordTokenUsage(async () => { await gate; throw new Error("secret raw database error"); }, "private-id", new Date()).then(() => { settled = true; });
    await Promise.resolve(); assert.equal(settled, false);
    release(); await pending;
    assert.deepEqual(diagnostics, [["Token usage recording failed"]]);
    console.warn = () => { throw new Error("diagnostic unavailable"); };
    await tryRecordTokenUsage(async () => { throw new Error("storage unavailable"); }, "private-id", new Date());
    await tryRecordTokenUsage(undefined, "private-id", new Date());
  } finally { release(); console.warn = original; }
});
