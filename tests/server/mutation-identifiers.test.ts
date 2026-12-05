import assert from "node:assert/strict";
import { it } from "node:test";
import type { PrismaClient } from "../../src/generated/prisma/client";
import * as results from "../../src/fsd/shared/api/result";
import { renameUserToken } from "../../src/server/tokens/api";
import { createBoardService as createBoardQueries } from "../../src/server/pipeline/api";
import { loadModule } from "./fixtures/load-module";

const userPath = "src/fsd/features/manage-user-token/api/manage-user-token.server.ts";
const backlogPath = "src/fsd/features/edit-backlog/api/edit-backlog.server.ts";

it("all four authenticated mutations reject malformed IDs before delegate writes or revalidation", async () => {
  let guards = 0; let writes = 0; let refreshes = 0;
  const write = async () => { writes++; return { count: 1 }; };
  const dependencies = {
    "next/cache": { revalidatePath: () => { refreshes++; } }, "@/fsd/shared/api/result": results,
    "@/fsd/shared/routes/project": { projectPath: () => "/p/mine/backlog" }, "@/fsd/shared/routes/user-tokens": { userTokensPath: () => "/settings/tokens" },
    "@/server/auth/guard": {
      requireProjectOwner: async () => { guards++; return { projectId: "p", userId: "u" }; },
      requireUser: async () => { guards++; return { userId: "u" }; },
      requireProjectWrite: async () => { guards++; return { ok: true, projectId: "p", userId: "u" }; },
    },
    "@/server/db": { prisma: { userToken: { updateMany: write } } },
    "@/server/tokens/api.server": {}, "@/server/tokens/api": { renameUserToken: write, setUserTokenSessionApprovals: write },
    "@/server/pipeline/api.server": { updateBacklog: write, removeBacklog: write },
  };
  const user = loadModule<typeof import("../../src/fsd/features/manage-user-token/api/manage-user-token.server")>(userPath, dependencies);
  const backlog = loadModule<typeof import("../../src/fsd/features/edit-backlog/api/edit-backlog.server")>(backlogPath, dependencies);
  for (const raw of [undefined, null, {}, { not: "one" }, "", " \n "]) {
    const id = raw as string;
    await assert.rejects(() => user.revokeUserToken(id), /Invalid token ID\./);
    assert.deepEqual(JSON.parse(JSON.stringify(await user.renameUserToken(id, "label"))), { success: false, error: "Token not found." });
    for (const update of [() => backlog.updateBacklogItem("mine", id, { status: "idle" }, new FormData()), () => backlog.removeBacklogItem("mine", id)]) assert.equal((await update()).status, "error");
  }
  assert.equal(guards, 24); assert.equal(writes, 0); assert.equal(refreshes, 0);
});

it("direct rename and backlog services reject malformed selectors without even reading DB", async () => {
  const db = {} as PrismaClient;
  const board = createBoardQueries(db);
  for (const raw of [undefined, null, {}, "", "  "]) {
    const id = raw as string;
    assert.equal((await renameUserToken(db, { tokenId: id, label: "name", userId: "u" })).ok, false);
    assert.equal((await board.updateBacklog("p", id, { title: "title", area: "", source: "", type: null, typeBefore: null })).ok, false);
    assert.equal((await board.removeBacklog("p", id)).ok, false);
  }
});
