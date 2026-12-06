import assert from "node:assert/strict";
import { it } from "node:test";
import type { ReactElement } from "react";
import { newToken } from "../../src/server/tokens/api";
import * as result from "../../src/fsd/shared/api/result";
import { registerWebProject } from "../../src/server/projects/registration-service";
import * as management from "../../src/server/tokens/rename-token";
import { Prisma } from "../../src/generated/prisma/client";
import { loadModule } from "./fixtures/load-module";

const plainObject = (value: unknown) => JSON.parse(JSON.stringify(value));
function loader(imports: Record<string, unknown>) {
  return <T>(path: string): T => loadModule<T>(path, imports);
}

it("actual device rename and disconnect keep the signed-in user's scope and refresh the device list", async () => {
  const writes: { where: unknown; data: Record<string, unknown> }[] = []; const refreshed: string[] = [];
  let guards = 0;
  const load = loader({
    "next/cache": { revalidatePath: (path: string) => refreshed.push(path) },
    "@/server/auth/guard": { requireUser: async () => { guards++; return { userId: "u" }; } },
    "@/server/db": { prisma: { userToken: { updateMany: async (args: { where: unknown; data: Record<string, unknown> }) => { writes.push(args); return { count: 1 }; } } } },
    "@/fsd/shared/api/result": result, "@/fsd/shared/routes/devices": { devicesPath: () => "/settings/devices" },
    "@/server/tokens/api": { ...management },
  });
  const action = load<typeof import("../../src/fsd/features/manage-device/api/manage-device.server")>("src/fsd/features/manage-device/api/manage-device.server.ts");

  const renamed = await action.renameDevice("desk", " studio mac ");
  await action.disconnectDevice("old");
  const blank = await action.renameDevice("desk", "  ");

  assert.deepEqual(plainObject(renamed), { success: true, data: null });
  assert.deepEqual(plainObject(blank), { success: false, error: "Enter a device name." });
  assert.deepEqual(plainObject(writes[0]), { where: { id: "desk", userId: "u" }, data: { label: "studio mac" } });
  assert.deepEqual(plainObject(writes[1]!.where), { id: "old", userId: "u", revokedAt: null });
  assert.ok(writes[1]!.data.revokedAt instanceof Date);
  assert.equal(writes.length, 2);
  assert.equal(guards, 3); assert.deepEqual(refreshed, ["/settings/devices", "/settings/devices"]);
});

it("actual web project action creates only a new project and issues no token", async () => {
  for (const existing of [false, true]) {
    const creates: Prisma.ProjectCreateArgs[] = []; let minted = 0;
    const transaction = {
      $queryRaw: async () => [],
      user: { findUniqueOrThrow: async () => ({ login: "owner", projectAvailabilityVersion: 0, subscription: null }), updateMany: async () => ({ count: 1 }) },
      projectAvailabilityEvent: { create: async () => ({}) },
      project: {
        findMany: async () => existing ? [{ id: "old", slug: "mine", ownerUserId: "u", repoOwner: "owner", repo: "repo", available: true, disconnectedAt: null }] : [],
        create: async (args: Prisma.ProjectCreateArgs) => { creates.push(args); return { id: "p" }; },
      },
      userToken: { create: async () => { minted++; return {}; } },
    } as unknown as Prisma.TransactionClient;
    const prisma = { $transaction: async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => run(transaction) } as unknown as Parameters<typeof registerWebProject>[0];
    const load = loader({
      "@/server/auth/guard": { requireUser: async () => ({ userId: "u" }) },
      "@/server/tokens/api": { newToken: () => { minted++; return newToken(); } },
      "@/server/projects/api.server": { registerWebProject: (input: Parameters<typeof registerWebProject>[1]) => registerWebProject(prisma, input) },
    });
    const action = load<typeof import("../../src/fsd/features/create-project/api/create-project.server")>("src/fsd/features/create-project/api/create-project.server.ts");
    const form = new FormData(); for (const [key, value] of Object.entries({ slug: "mine", owner: "owner", repo: "repo" })) form.set(key, value);
    const response = await action.createProject({ status: "idle" }, form);
    assert.equal(response.status, existing ? "existing" : "created"); assert.equal(creates.length, existing ? 0 : 1);
    assert.deepEqual(Object.keys(response).sort(), ["slug", "status"]);
    assert.equal(minted, 0);
    if (!existing) assert.equal("tokens" in creates[0].data, false);
  }
});

it("actual Connected devices route lists only the user's connected devices without usage writes and offers the switch by plan", async () => {
  const queries: { kind: string; args: unknown }[] = []; const guards: string[] = [];
  const token = { id: "t", label: "laptop", deviceOs: "macos", createdAt: new Date(), lastUsedAt: new Date(), usageTrackingStartedAt: null, sessionApprovals: true };
  const delegate = (kind: string) => ({ findMany: async (args: unknown) => { queries.push({ kind, args: plainObject(args) }); return [token]; }, updateMany: async () => { assert.fail("web list must not write usage"); } });
  const PageComponent = () => null;
  const noop = async () => { assert.fail("list rendering must not invoke a mutation"); };
  const shown: unknown[] = [];
  for (const plan of ["pro", "free"] as const) {
    const load = loader({
      "@/server/db": { prisma: { userToken: delegate("user") } },
      "@/server/auth/guard": { requireUser: async () => { guards.push("user"); return { userId: "u" }; } },
      "@/fsd/pages/connected-devices/index.server": { ConnectedDevicesPage: PageComponent },
      "@/fsd/features/manage-device/index.server": { disconnectDevice: noop, renameDevice: noop, setSessionApprovals: noop },
      "@/fsd/widgets/app-header": { AppHeader: () => null }, "@/fsd/widgets/app-header/index.server": { loadHeaderUser: async () => ({ login: "owner", plan }) },
    });
    const devicesPage = load<{ default: () => Promise<ReactElement> }>("src/app/(app)/settings/devices/page.tsx");
    const element = await devicesPage.default();
    const props = (element.props as { children: ReactElement[] }).children[1].props as { devices: unknown[]; approvals: string; setSessionApprovals: unknown; disconnect: unknown };
    assert.equal(props.devices[0], token); assert.equal(props.setSessionApprovals, noop); assert.equal(props.disconnect, noop);
    shown.push(props.approvals);
  }
  assert.deepEqual(shown, ["switch", "hidden"]);
  assert.deepEqual(guards, ["user", "user"]);
  assert.equal(queries.length, 2);
  for (const query of queries) {
    const { where: { OR: [noExpiry, notExpired], ...scope }, ...rest } = query.args as { where: { OR: [unknown, { expiresAt: { gt: string } }] } };
    assert.deepEqual(scope, { userId: "u", parentTokenId: null, revokedAt: null });
    assert.deepEqual(noExpiry, { expiresAt: null });
    assert.ok(!Number.isNaN(Date.parse(notExpired.expiresAt.gt)));
    assert.deepEqual(rest, { select: { id: true, label: true, deviceOs: true, createdAt: true, lastUsedAt: true, usageTrackingStartedAt: true, sessionApprovals: true }, orderBy: { createdAt: "desc" } });
  }
});

it("web action registers once without a token and preserves single-attempt collision/error behavior", async () => {
  for (const error of [new Prisma.PrismaClientKnownRequestError("collision", { code: "P2002", clientVersion: "7.10.0", meta: { target: ["slug"] } }), new Error("storage failed")]) {
    let minted = 0, attempts = 0, registrations = 0;
    const prisma = { $transaction: async () => { attempts++; throw error; } } as unknown as Parameters<typeof registerWebProject>[0];
    const load = loader({
      "@/server/auth/guard": { requireUser: async () => ({ userId: "u" }) },
      "@/server/tokens/api": { newToken: () => { minted++; return newToken(); } },
      "@/server/projects/api.server": { registerWebProject: (input: Parameters<typeof registerWebProject>[1]) => {
        registrations++; assert.deepEqual(Object.keys(input).sort(), ["branch", "name", "owner", "repo", "slug", "userId"]);
        return registerWebProject(prisma, input);
      } },
    });
    const action = load<typeof import("../../src/fsd/features/create-project/api/create-project.server")>("src/fsd/features/create-project/api/create-project.server.ts");
    const form = new FormData(); for (const [key, value] of Object.entries({ slug: "mine", owner: "owner", repo: "repo" })) form.set(key, value);
    const pending = action.createProject({ status: "idle" }, form);
    if (error instanceof Prisma.PrismaClientKnownRequestError) assert.deepEqual(JSON.parse(JSON.stringify(await pending)), { status: "error", error: "'mine' is already taken." });
    else await assert.rejects(pending, e => e === error);
    assert.equal(attempts, 1); assert.equal(registrations, 1); assert.equal(minted, 0);
  }
});
