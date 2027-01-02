import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { it } from "node:test";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { seedDemo } from "../../../scripts/verify/seed";
import { testDatabaseUrl } from "./support";

const runId = "demo-release-announcement";
const previewText = "[1] Preview only (not released): supplied change “Find a stage by name.”";

const loopbackError = "The demo seed test requires a loopback database without query parameters or a fragment.";

function loopbackUrl(value: string): URL {
  const url = new URL(value);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && !/[?#]/.test(url.href), loopbackError);
  return url;
}

it("rejects remote hosts, query parameters and fragments before a fixture connection", () => {
  const base = "postgresql://stagekeeper@127.0.0.1/stagekeeper_test_suite";
  for (const value of [base.replace("127.0.0.1", "example.invalid"), base + "?application_name=demo", base + "#note", base + "?", base + "#"]) {
    assert.throws(() => loopbackUrl(value), { message: loopbackError });
  }
});

it("persists the exact signed-in screen fixture at review, without an owner decision or export", async () => {
  const parent = loopbackUrl(testDatabaseUrl());
  const url = new URL(parent.href);
  const database = `stagekeeper_test_demo_${randomUUID().replaceAll("-", "")}`;
  url.pathname = "/" + database;
  const admin = new pg.Client({ connectionString: parent.href });
  await admin.connect();
  let db: PrismaClient | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    created = true;
    const raw = new pg.Client({ connectionString: url.href });
    await raw.connect();
    try {
      const migrations = new URL("../../../prisma/migrations/", import.meta.url);
      const dirs = readdirSync(migrations, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
      for (const dir of dirs) await raw.query(readFileSync(new URL(dir + "/migration.sql", migrations), "utf8"));
    } finally { await raw.end(); }
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
    const counts = (client: PrismaClient) => client.$transaction([
      client.workflowWorkspace.count(), client.workflowInstance.count(), client.workflowArtifact.count(), client.workflowEntry.count(),
    ]);
    assert.deepEqual(await counts(db), [0, 0, 0, 0]);
    const { userId } = await seedDemo(url.href);
    assert.deepEqual(await counts(db), [1, 2, 2, 2]);
    assert.equal(await db.workflowInstance.count({ where: { projectSpaceId: null } }), 1);
    assert.equal(await db.projectSpace.count(), 1);
    assert.deepEqual(await db.projectSpace.findUniqueOrThrow({ where: { id: "demo-project-space" },
      select: { ownerUserId: true, repositoryProjectId: true } }), { ownerUserId: userId, repositoryProjectId: null });
    const read = (id: string) => db!.workflowInstance.findUniqueOrThrow({
      where: { id },
      select: {
        projectSpaceId: true, workspace: { select: { owner: { select: { id: true, login: true, githubId: true } } } },
        recipe: true, recipeRevision: true, version: true, phase: true, artifactVersion: true,
        reviewVersion: true, decisionVersion: true,
        artifacts: { select: { revision: true, input: true, text: true, entries: {
          select: { version: true, contract: true, contractRevision: true, actor: true, purpose: true, choice: true, basedOnVersion: true },
        } } },
      },
    });
    const run = await read(runId);
    assert.deepEqual(await read("demo-project-announcement"), { ...run, projectSpaceId: "demo-project-space" });
    assert.deepEqual(run, {
      projectSpaceId: null, workspace: { owner: { id: userId, login: "demo-owner", githubId: -1 } },
      recipe: "release-announcement", recipeRevision: 1, version: 1, phase: "review", artifactVersion: 1, reviewVersion: null, decisionVersion: null,
      artifacts: [{
        revision: 1, text: previewText, input: {
          changes: [{ statement: "Find a stage by name.", source: "Demo change 12", approval: "Demo review 12", release: "preview" }],
          audience: "Project editors", brandRevision: "Demo guide 1", brandGuidance: "Use plain language.",
        },
        entries: [{ version: 1, contract: "announcement-draft", contractRevision: 1, actor: "local-composer", purpose: "compose-draft", choice: "draft", basedOnVersion: null }],
      }],
    });
  } finally {
    try {
      await db?.$disconnect();
      if (created) await admin.query(`DROP DATABASE "${database}"`);
    } finally { await admin.end(); }
  }
});
