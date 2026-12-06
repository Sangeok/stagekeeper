import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { disconnectDevice, setSessionApprovals } from "./manage-device.server";

type Change = { userId: string; tokenId: string; enabled: boolean };
type Revocation = { where: Record<string, unknown>; data: { revokedAt: unknown } };

function loadActions({ signedIn = true, refused = false } = {}) {
  const code = ts.transpileModule(readFileSync("src/fsd/features/manage-device/api/manage-device.server.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const changes: Change[] = [];
  const revocations: Revocation[] = [];
  const refreshed: string[] = [];
  const prisma = { userToken: { updateMany: async (args: Revocation) => { revocations.push(args); return { count: 1 }; } } };
  const unused = () => assert.fail("only the session approvals and disconnect paths may run");
  const deps: Record<string, unknown> = {
    "next/cache": { revalidatePath: (path: string) => { refreshed.push(path); } },
    "@/server/auth/guard": { requireUser: async () => { if (!signedIn) throw new Error("NEXT_REDIRECT"); return { userId: "u" }; } },
    "@/server/db": { prisma },
    "@/server/tokens/api": {
      renameUserToken: unused,
      setUserTokenSessionApprovals: async (db: unknown, input: Change) => {
        assert.equal(db, prisma);
        changes.push({ ...input });
        return refused ? { ok: false, reason: "Device not found." } : { ok: true, item: null };
      },
    },
    "@/fsd/shared/api/result": { success: unused, failure: unused },
    "@/fsd/shared/routes/devices": { devicesPath: () => "/settings/devices" },
  };
  const exports = {} as { setSessionApprovals: typeof setSessionApprovals; disconnectDevice: typeof disconnectDevice };
  runInNewContext(code, { exports, require: (name: string) => Object.hasOwn(deps, name) ? deps[name] : assert.fail(`unexpected import ${name}`) });
  return { actions: exports, changes, revocations, refreshed };
}

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

it("switches session approvals for the signed-in user's device and refreshes the device list", async () => {
  for (const enabled of [true, false]) {
    const { actions, changes, refreshed } = loadActions();

    await actions.setSessionApprovals(form({ tokenId: "t1", enabled: String(enabled) }));

    assert.deepEqual(changes, [{ userId: "u", tokenId: "t1", enabled }]);
    assert.deepEqual(refreshed, ["/settings/devices"]);
  }
});

it("refreshes the list without throwing when the device can no longer be changed", async () => {
  const { actions, changes, refreshed } = loadActions({ refused: true });

  await actions.setSessionApprovals(form({ tokenId: "gone", enabled: "true" }));

  assert.equal(changes.length, 1);
  assert.deepEqual(refreshed, ["/settings/devices"]);
});

it("rejects a malformed switch request or a signed-out caller before any change", async () => {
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

it("disconnects by revoking only the signed-in user's still-connected device and refreshes the list", async () => {
  const { actions, revocations, refreshed } = loadActions();

  await actions.disconnectDevice("t1");

  assert.equal(revocations.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(revocations[0]!.where)), { id: "t1", userId: "u", revokedAt: null });
  assert.equal(Object.prototype.toString.call(revocations[0]!.data.revokedAt), "[object Date]");
  assert.deepEqual(refreshed, ["/settings/devices"]);
});

it("refuses a malformed disconnect or a signed-out caller without revoking anything", async () => {
  for (const id of ["", "  ", undefined, null, {}]) {
    const { actions, revocations, refreshed } = loadActions();
    await assert.rejects(actions.disconnectDevice(id as string), /Invalid device ID\./);
    assert.deepEqual([revocations, refreshed], [[], []]);
  }
  const { actions, revocations, refreshed } = loadActions({ signedIn: false });
  await assert.rejects(actions.disconnectDevice("t1"), /NEXT_REDIRECT/);
  assert.deepEqual([revocations, refreshed], [[], []]);
});
