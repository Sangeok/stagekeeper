import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { setSessionApprovals } from "./manage-user-token.server";

type Change = { userId: string; tokenId: string; enabled: boolean };

function loadActions({ signedIn = true, refused = false } = {}) {
  const code = ts.transpileModule(readFileSync("src/fsd/features/manage-user-token/api/manage-user-token.server.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const prisma = { name: "prisma" };
  const changes: Change[] = [];
  const refreshed: string[] = [];
  const unused = () => assert.fail("only the session approvals path may run");
  const deps: Record<string, unknown> = {
    "next/cache": { revalidatePath: (path: string) => { refreshed.push(path); } },
    "@/server/auth/guard": { requireUser: async () => { if (!signedIn) throw new Error("NEXT_REDIRECT"); return { userId: "u" }; } },
    "@/server/db": { prisma },
    "@/server/tokens/api": {
      newToken: unused, renameUserToken: unused,
      setUserTokenSessionApprovals: async (db: unknown, input: Change) => {
        assert.equal(db, prisma);
        changes.push({ ...input });
        return refused ? { ok: false, reason: "Token not found." } : { ok: true, item: null };
      },
    },
    "@harness/app-core/tokens/validity.mjs": { parseTokenExpiry: unused },
    "@/fsd/shared/api/result": { success: unused, failure: unused },
    "@/fsd/shared/routes/user-tokens": { userTokensPath: () => "/settings/tokens" },
  };
  const exports = {} as { setSessionApprovals: typeof setSessionApprovals };
  runInNewContext(code, { exports, require: (name: string) => Object.hasOwn(deps, name) ? deps[name] : assert.fail(`unexpected import ${name}`) });
  return { actions: exports, changes, refreshed };
}

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

it("switches session approvals for the signed-in user's token and refreshes the token list", async () => {
  for (const enabled of [true, false]) {
    const { actions, changes, refreshed } = loadActions();

    await actions.setSessionApprovals(form({ tokenId: "t1", enabled: String(enabled) }));

    assert.deepEqual(changes, [{ userId: "u", tokenId: "t1", enabled }]);
    assert.deepEqual(refreshed, ["/settings/tokens"]);
  }
});

it("refreshes the list without throwing when the token can no longer be changed", async () => {
  const { actions, changes, refreshed } = loadActions({ refused: true });

  await actions.setSessionApprovals(form({ tokenId: "gone", enabled: "true" }));

  assert.equal(changes.length, 1);
  assert.deepEqual(refreshed, ["/settings/tokens"]);
});

it("rejects a malformed request or a signed-out caller before any change", async () => {
  const malformed: Record<string, string>[] = [{ enabled: "true" }, { tokenId: " ", enabled: "true" }, { tokenId: "t1" }, { tokenId: "t1", enabled: "yes" }];
  for (const fields of malformed) {
    const { actions, changes, refreshed } = loadActions();
    await assert.rejects(actions.setSessionApprovals(form(fields)), JSON.stringify(fields));
    assert.deepEqual([changes, refreshed], [[], []], JSON.stringify(fields));
  }
  const { actions, changes, refreshed } = loadActions({ signedIn: false });
  await assert.rejects(actions.setSessionApprovals(form({ tokenId: "t1", enabled: "true" })), /NEXT_REDIRECT/);
  assert.deepEqual([changes, refreshed], [[], []]);
});
