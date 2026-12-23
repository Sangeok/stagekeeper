import assert from "node:assert/strict";
import { it } from "node:test";
import { productionOwnerConfiguration, productionOwnerDatabase } from "@harness/app-core/operations/owner-config";
import { parseOwnerRegistrationArgs } from "./owner-registration";

const config = {
  ADMIN_REALM: "production", VERCEL_ENV: "production", ADMIN_SERVICE_ORIGIN: "https://stagekeeper.dev",
  ADMIN_OWNER_GITHUB_ID: "2147483647", ADMIN_OWNER_AUTH: "github", DATABASE_URL: "postgresql://fixture@127.0.0.1:55432/sample",
};

it("requires the exact paired production owner configuration and canonical positive integer ID", () => {
  assert.deepEqual(productionOwnerConfiguration(config), { githubId: 2147483647, authentication: "github" });
  assert.deepEqual(productionOwnerConfiguration({ ...config, ADMIN_OWNER_AUTH: "totp" }), { githubId: 2147483647, authentication: "totp" });
  for (const patch of [
    { VERCEL_ENV: undefined }, { VERCEL_ENV: "preview" }, { ADMIN_REALM: "local" }, { ADMIN_SERVICE_ORIGIN: "http://stagekeeper.dev" },
    { ADMIN_SERVICE_ORIGIN: "https://stagekeeper.dev/" }, { ADMIN_SERVICE_ORIGIN: "https://stagekeeper.dev.invalid" },
    { ADMIN_OWNER_AUTH: "Github" }, { ADMIN_OWNER_AUTH: undefined }, { ADMIN_OWNER_GITHUB_ID: undefined },
    { ADMIN_OWNER_GITHUB_ID: "01" }, { ADMIN_OWNER_GITHUB_ID: "2147483648" }, { ADMIN_OWNER_GITHUB_ID: "1.0" },
  ]) assert.equal(productionOwnerConfiguration({ ...config, ...patch }), null);
});

it("requires an unambiguous PostgreSQL database name for production owner scope", () => {
  assert.equal(productionOwnerDatabase(config), "sample");
  assert.equal(productionOwnerDatabase({ ...config, DATABASE_URL: config.DATABASE_URL + "?sslmode=require" }), "sample");
  for (const url of ["https://example.invalid/sample", "postgresql:///sample", "postgresql://localhost/sample%2Fother", config.DATABASE_URL + "?dbname=other", config.DATABASE_URL + "#other"])
    assert.equal(productionOwnerDatabase({ ...config, DATABASE_URL: url }), null);
});

it("parses owner registration preview and explicit versioned apply without exposing a role argument", () => {
  assert.deepEqual(parseOwnerRegistrationArgs(["register", "--target", "123"]), { action: "register", githubId: 123 });
  assert.deepEqual(parseOwnerRegistrationArgs(["rotate", "--target", "123", "--apply", "--expect", "2", "--confirm", "rotate:123:2:totp"]), {
    action: "rotate", githubId: 123, apply: { expectedRevision: 2, confirmation: "rotate:123:2:totp" },
  });
  assert.equal(parseOwnerRegistrationArgs(["register", "--target", "01"]), null);
  assert.equal(parseOwnerRegistrationArgs(["register", "--target", "123", "--role", "admin"]), null);
});
