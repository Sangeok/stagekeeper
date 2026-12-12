import assert from "node:assert/strict";
import { it } from "node:test";
import { deletionSecret, githubIdHash } from "./deletion";

const secret = "a".repeat(32);

it("gives one GitHub ID the same hash under one secret and a different hash under another", () => {
  assert.equal(githubIdHash(secret, 4242), githubIdHash(secret, 4242));
  assert.notEqual(githubIdHash(secret, 4242), githubIdHash(secret, 4243));
  assert.notEqual(githubIdHash(secret, 4242), githubIdHash("b".repeat(32), 4242));
});

it("does not carry the GitHub ID in the hash", () => {
  assert.match(githubIdHash(secret, 4242), /^[0-9a-f]{64}$/);
  assert.ok(!githubIdHash(secret, 4242).includes("4242"));
});

it("refuses a missing or short secret", () => {
  assert.throws(() => deletionSecret(undefined));
  assert.throws(() => deletionSecret("short"));
  assert.equal(deletionSecret(secret), secret);
});
