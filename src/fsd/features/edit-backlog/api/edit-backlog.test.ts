import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { toItemType } from "@harness/app-core/pipeline/backlog.mjs";
import ts from "typescript";
import { projectPath } from "@/fsd/shared/routes/project";
import type * as EditBacklog from "./edit-backlog.server";

const compiledAction = ts.transpileModule(readFileSync("src/fsd/features/edit-backlog/api/edit-backlog.server.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

type ScheduledWork = () => Promise<void>;

function loadActions({ enabled = true, writable = true, updateSucceeds = true, scheduleFails = false, recordFails = false } = {}) {
  const scheduled: ScheduledWork[] = [];
  const records: string[] = [];
  const invalidations: string[] = [];
  const updates: string[] = [];
  const dependencies: Record<string, unknown> = {
    "@harness/app-core/pipeline/backlog.mjs": { toItemType },
    "next/cache": { revalidatePath: (path: string) => invalidations.push(path) },
    "next/server": { after: (work: ScheduledWork) => {
      if (scheduleFails) throw new Error("scheduler unavailable");
      scheduled.push(work);
    } },
    "@/fsd/shared/routes/project": { projectPath },
    "@/server/auth/guard": { requireProjectWrite: async () => writable
      ? { ok: true, userId: "fixture-authenticated-owner", projectId: "fixture-project" }
      : { ok: false, reason: "Project is read-only." } },
    "@/server/pipeline/api.server": {
      addBacklog: async () => ({ ok: true }),
      updateBacklog: async (projectId: string, key: string) => {
        updates.push(`${projectId}/${key}`);
        return updateSucceeds ? { ok: true } : { ok: false, reason: "Item changed." };
      },
      removeBacklog: async () => ({ ok: true }),
    },
    "@/server/measurement/api.server": {
      localUsageEnabled: () => enabled,
      recordBacklogEdit: async (userId: string) => {
        records.push(userId);
        if (recordFails) throw new Error("measurement unavailable");
      },
    },
  };
  const actions = {} as typeof EditBacklog;
  runInNewContext(compiledAction, { exports: actions, require: (name: string) => {
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  } });

  const form = new FormData();
  form.set("title", "Fixture work item");
  form.set("userId", "fixture-forged-owner");
  return { actions, form, scheduled, records, invalidations, updates };
}

it("schedules only the authenticated owner ID after a successful web edit", async () => {
  const { actions, form, scheduled, records, invalidations, updates } = loadActions();
  const result = await actions.updateBacklogItem("demo", "WORK-1", { status: "idle" }, form);

  assert.equal(result.status, "saved");
  assert.deepEqual(updates, ["fixture-project/WORK-1"]);
  assert.deepEqual(invalidations, ["/p/demo/backlog"]);
  assert.deepEqual(records, []);
  assert.equal(scheduled.length, 1);
  await scheduled[0]();
  assert.deepEqual(records, ["fixture-authenticated-owner"]);
});

it("leaves measurement untouched for disabled collection, rejected edits, adding, and removing", async () => {
  for (const [options, key, status, updated] of [
    [{ enabled: false }, "WORK-1", "saved", true],
    [{ writable: false }, "WORK-1", "error", false],
    [{ updateSucceeds: false }, "WORK-1", "error", true],
    [{}, "", "error", false],
  ] as const) {
    const { actions, form, scheduled, records, updates } = loadActions(options);
    const result = await actions.updateBacklogItem("demo", key, { status: "idle" }, form);
    assert.equal(result.status, status);
    assert.equal(updates.length, Number(updated));
    assert.deepEqual(scheduled, []);
    assert.deepEqual(records, []);
  }

  const { actions, form, scheduled, records } = loadActions();
  assert.equal((await actions.addBacklogItem("demo", { status: "idle" }, form)).status, "saved");
  assert.equal((await actions.removeBacklogItem("demo", "WORK-1")).status, "saved");
  assert.deepEqual(scheduled, []);
  assert.deepEqual(records, []);
});

it("returns the saved result even when scheduling or writing the observation fails", async () => {
  const unavailable = loadActions({ scheduleFails: true });
  assert.equal((await unavailable.actions.updateBacklogItem("demo", "WORK-1", { status: "idle" }, unavailable.form)).status, "saved");
  assert.deepEqual(unavailable.invalidations, ["/p/demo/backlog"]);

  const failing = loadActions({ recordFails: true });
  assert.equal((await failing.actions.updateBacklogItem("demo", "WORK-1", { status: "idle" }, failing.form)).status, "saved");
  assert.equal(failing.scheduled.length, 1);
  await assert.doesNotReject(failing.scheduled[0]);
  assert.deepEqual(failing.records, ["fixture-authenticated-owner"]);
});
