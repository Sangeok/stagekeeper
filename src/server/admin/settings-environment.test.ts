import assert from "node:assert/strict";
import { it } from "node:test";
import { matchesSettingsDatabase } from "./settings-environment";

it("accepts the published CI PostgreSQL port when the database reports its Docker bridge address", () => {
  const name = "stagekeeper_test_ci";
  const local = new URL("postgresql://localhost:5432/" + name);
  const container = { name, host: "172.19.0.2", port: 5432 };

  assert.equal(matchesSettingsDatabase(name, local, container, true), true);
  assert.equal(matchesSettingsDatabase(name, local, container, false), false);
  assert.equal(matchesSettingsDatabase(name, local, { ...container, host: "8.8.8.8" }, true), false);
  assert.equal(matchesSettingsDatabase(name, local, { ...container, port: 5433 }, true), false);
  assert.equal(matchesSettingsDatabase(name, local, { ...container, name: "stagekeeper_test_members" }, true), false);
  assert.equal(matchesSettingsDatabase(name, new URL("postgresql://127.0.0.1:5432/" + name), container, true), false);
});

it("requires the actual PostgreSQL address and port for a regular synthetic database", () => {
  const name = "stagekeeper_test_suite";
  const local = new URL("postgresql://127.0.0.1:54736/" + name);
  const server = { name, host: "127.0.0.1", port: 54736 };

  assert.equal(matchesSettingsDatabase(name, local, server, true), true);
  assert.equal(matchesSettingsDatabase(name, local, { ...server, host: "172.19.0.2" }, true), false);
  assert.equal(matchesSettingsDatabase(name, local, { ...server, port: 5432 }, false), false);
  assert.equal(matchesSettingsDatabase(name, local, { ...server, host: null }, false), false);
});
