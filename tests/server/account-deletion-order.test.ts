import assert from "node:assert/strict";
import { it } from "node:test";
import { loadModule } from "./fixtures/load-module";

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function account(options: { polarFails?: boolean; githubFails?: boolean } = {}) {
  const calls: string[] = [];
  const loaded = loadModule<typeof import("../../src/server/account/api.server")>("src/server/account/api.server.ts", {
    "@/server/billing/api.server": { endPolarCustomer: async (userId: string) => { calls.push(`polar:${userId}`); if (options.polarFails) throw new Error("polar down"); } },
    "@/server/db": { prisma: {} },
    "@/server/github/api.server": { endRepositoryConnection: async () => { calls.push("github"); if (options.githubFails) throw new Error("github down"); return { providerRevoked: true }; } },
    "./deletion": {
      deletionSecret: (value: string | undefined) => value, purgeDeletionRecords: async () => 0,
      deleteAccount: async () => { calls.push("delete"); return { deleted: true }; },
    },
  }, { process: { env: { AUTH_SECRET: "a".repeat(32) } }, console: { info: () => undefined, error: () => undefined } });
  return { calls, deleteUserAccount: loaded.deleteUserAccount };
}

it("ends the subscription first, then revokes GitHub access, then deletes", async () => {
  const fixture = account();
  assert.deepEqual(plain(await fixture.deleteUserAccount("u")), { deleted: true, githubAccessRevoked: true, subscriptionEnded: true });
  assert.deepEqual(plain(fixture.calls), ["polar:u", "github", "delete"]);
});

it("deletes nothing and touches nothing else when the subscription could not be ended", async () => {
  const fixture = account({ polarFails: true });
  assert.deepEqual(plain(await fixture.deleteUserAccount("u")), { deleted: false, githubAccessRevoked: false, subscriptionEnded: false });
  assert.deepEqual(plain(fixture.calls), ["polar:u"]);
});

it("still deletes when GitHub does not confirm the revocation", async () => {
  const fixture = account({ githubFails: true });
  assert.deepEqual(plain(await fixture.deleteUserAccount("u")), { deleted: true, githubAccessRevoked: false, subscriptionEnded: true });
  assert.deepEqual(plain(fixture.calls), ["polar:u", "github", "delete"]);
});
