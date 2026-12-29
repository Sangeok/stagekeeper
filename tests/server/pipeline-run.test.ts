import assert from "node:assert/strict";
import { it } from "node:test";
import type * as PipelineActions from "@/fsd/features/edit-pipeline/index.server";
import * as input from "@/fsd/features/edit-pipeline/model/run-pipeline-input";
import * as results from "@/fsd/shared/api/result";
import * as routes from "@/fsd/shared/routes/project";
import { loadModule } from "./fixtures/load-module";

const graphKey = "a".repeat(64);

function runActions(started: { ok: true } | { ok: false; reason: string }) {
  const calls: unknown[][] = [], revalidated: unknown[][] = [];
  const actions = loadModule<Pick<typeof PipelineActions, "startProjectRunAction">>("src/fsd/features/edit-pipeline/api/run-pipeline.server.ts", {
    "next/cache": { revalidatePath: (...args: unknown[]) => { revalidated.push(args); } },
    "@/server/auth/guard": { requireProjectWrite: async () => ({ ok: true, userId: "owner", projectId: "project" }) },
    "@/server/db": { prisma: {} },
    "@/server/pipeline/api": { startProjectWork: async (...args: unknown[]) => { calls.push(args.slice(1)); return started; } },
    "@/fsd/shared/api/result": results,
    "@/fsd/shared/routes/project": routes,
    "../model/run-pipeline-input": input,
  });
  return { actions, calls, revalidated };
}

it("opens the started pipeline by its encoded id and refreshes the project", async () => {
  const f = runActions({ ok: true });
  const result = await f.actions.startProjectRunAction("mine", "docs & scout/1", graphKey);
  assert.equal(result.success, true);
  assert.equal(result.success && result.data.href, "/p/mine/pipeline?pipeline=docs%20%26%20scout%2F1");
  assert.deepEqual(f.calls, [["project", "owner", "docs & scout/1", graphKey]]);
  assert.deepEqual(f.revalidated, [["/(app)/p/[slug]", "layout"]]);
});

it("returns the refusal without refreshing when the pipeline does not start", async () => {
  const f = runActions({ ok: false, reason: "Already running." });
  assert.deepEqual(await f.actions.startProjectRunAction("mine", "default", graphKey), { success: false, error: "Already running." });
  assert.deepEqual(f.revalidated, []);
});
