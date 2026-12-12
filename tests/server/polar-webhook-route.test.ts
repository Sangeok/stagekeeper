import assert from "node:assert/strict";
import { it } from "node:test";
import { loadModule } from "./fixtures/load-module";

type Input = { body: string; headers: Record<string, string> };

function route(handle: (input: Input) => Promise<string>) {
  return loadModule<typeof import("../../src/app/api/polar/webhook/route")>("src/app/api/polar/webhook/route.ts", {
    "@/server/billing/api.server": { handlePolarWebhook: handle },
  }, { Buffer, Response, Object, console: { error: () => undefined } });
}

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://stagekeeper.test/api/polar/webhook", { method: "POST", body, headers });

it("passes the raw body and the headers on and answers each outcome without a body", async () => {
  for (const [outcome, status] of [["applied", 204], ["ignored", 204], ["duplicate", 204], ["rejected", 403], ["closed", 503]] as const) {
    const seen: Input[] = [];
    const response = await route(async (input) => { seen.push(input); return outcome; }).POST(post('{"type":"subscription.updated"}', { "webhook-id": "msg_1" }));
    assert.equal(response.status, status, outcome);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(await response.text(), "");
    assert.equal(seen[0].body, '{"type":"subscription.updated"}');
    assert.equal(seen[0].headers["webhook-id"], "msg_1");
  }
});

it("answers 500 without details when handling fails, so Polar sends the event again", async () => {
  const response = await route(async () => { throw new Error("database-credential"); }).POST(post("{}"));
  assert.equal(response.status, 500);
  assert.equal(await response.text(), "");
});

it("refuses a body over 256 KB before handling it", async () => {
  let calls = 0;
  const response = await route(async () => { calls++; return "applied"; }).POST(post("x".repeat(262_145)));
  assert.equal(response.status, 413);
  assert.equal(calls, 0);
});
