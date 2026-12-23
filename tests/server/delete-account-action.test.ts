import assert from "node:assert/strict";
import { it } from "node:test";
import { redirect } from "next/navigation";
import * as results from "@/fsd/shared/api/result";
import * as routes from "@/fsd/shared/routes/account";
import * as messages from "@/fsd/features/delete-account/model/messages";
import { loadModule } from "./fixtures/load-module";

const actionPath = "src/fsd/features/delete-account/api/delete-account.server.ts";

function action(options: { login?: string | null; revoked?: boolean; fails?: boolean; subscriptionStays?: boolean; restricted?: boolean; deleted?: boolean } = {}) {
  const calls: string[] = [];
  const loaded = loadModule<typeof import("@/fsd/features/delete-account/index.server")>(actionPath, {
    "next/navigation": { redirect },
    "@/fsd/shared/api/result": results,
    "@/fsd/shared/routes/account": routes,
    "../model/messages": messages,
    "@/server/auth/guard": { requireAccount: async () => { calls.push("guard"); return { userId: "viewer", restricted: options.restricted ?? false }; } },
    "@/server/auth/index": { signOut: async (input: unknown) => { assert.equal(JSON.stringify(input), JSON.stringify({ redirect: false })); calls.push("signOut"); } },
    "@/server/db": { prisma: { user: { findUnique: async () => options.login === null ? null : { login: options.login ?? "octo-owner" } } } },
    "@/server/account/api.server": { deleteUserAccount: async (userId: string) => {
      calls.push(`delete:${userId}`);
      if (options.fails) throw new Error("database down");
      if (options.subscriptionStays) return { deleted: false, githubAccessRevoked: false, subscriptionEnded: false };
      return { deleted: options.deleted ?? true, githubAccessRevoked: options.revoked ?? true, subscriptionEnded: true };
    } },
  });
  return { calls, deleteAccount: loaded.deleteAccount };
}

const redirectsTo = (path: string) => (error: unknown) => typeof error === "object" && error !== null && "digest" in error
  && typeof error.digest === "string" && error.digest.includes(`;${path};`);

it("refuses anything but the stored username and deletes nothing", async () => {
  for (const typed of ["", "octo", "OCTO-OWNER", "octo-owner2", undefined, null, 3, { login: "octo-owner" }]) {
    const fixture = action();
    assert.deepEqual(await fixture.deleteAccount(typed as string), results.failure(messages.USERNAME_MISMATCH));
    assert.deepEqual(fixture.calls, ["guard"]);
  }
  const gone = action({ login: null });
  assert.deepEqual(await gone.deleteAccount("octo-owner"), results.failure(messages.USERNAME_MISMATCH));
  assert.deepEqual(gone.calls, ["guard"]);
});

it("deletes the signed-in account, signs out and lands on the finished page", async () => {
  const fixture = action();
  await assert.rejects(fixture.deleteAccount(" octo-owner "), redirectsTo("/account-deleted"));
  assert.deepEqual(fixture.calls, ["guard", "delete:viewer", "signOut"]);
});

it("carries an unconfirmed GitHub revocation to the finished page", async () => {
  const fixture = action({ revoked: false });
  await assert.rejects(fixture.deleteAccount("octo-owner"), redirectsTo("/account-deleted?github=check"));
});

it("allows a restricted member to confirm and delete their own account", async () => {
  const fixture = action({ restricted: true });
  await assert.rejects(fixture.deleteAccount("octo-owner"), redirectsTo("/account-deleted"));
  assert.deepEqual(fixture.calls, ["guard", "delete:viewer", "signOut"]);
});

it("does not announce completion or sign out if the final delete did not remove an account", async () => {
  const fixture = action({ deleted: false });
  assert.deepEqual(await fixture.deleteAccount("octo-owner"), results.failure(messages.DELETE_FAILED));
  assert.deepEqual(fixture.calls, ["guard", "delete:viewer"]);
});

it("keeps the session and says so when the deletion fails", async () => {
  const fixture = action({ fails: true });
  assert.deepEqual(await fixture.deleteAccount("octo-owner"), results.failure(messages.DELETE_FAILED));
  assert.deepEqual(fixture.calls, ["guard", "delete:viewer"]);
});

it("keeps the session and names the subscription when Polar did not end it", async () => {
  const fixture = action({ subscriptionStays: true });
  assert.deepEqual(await fixture.deleteAccount("octo-owner"), results.failure(messages.SUBSCRIPTION_NOT_ENDED));
  assert.match(messages.SUBSCRIPTION_NOT_ENDED, /^Could not end your subscription\. Try again, or write to \S+@\S+\.$/);
  assert.deepEqual(fixture.calls, ["guard", "delete:viewer"]);
});
