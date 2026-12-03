import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateTestDatabase } from "../../lib/test-database.mjs";
import { withPrisma } from "../../lib/prisma";

async function verify() {
  const { values } = parseArgs({ options: {
    root: { type: "string" }, key: { type: "string" }, codex: { type: "string" }, claude: { type: "string" },
  } });
  const { root, key, codex, claude } = values;
  assert.ok(root && key && codex && claude, "Pass --root, --key, --codex and --claude with the checkout and observed model IDs.");
  const database = validateTestDatabase(process.env);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(database).hostname), "A local test database is required.");
  console.log(JSON.stringify(await verifyMixedWorkflow({ root, key, codex, claude, database })));
}

export async function verifyMixedWorkflow({ root, key, codex, claude, database }: {
  root: string; key: string; codex: string; claude: string; database: string;
}) {
  const { project } = JSON.parse(readFileSync(join(root, "harness.json"), "utf8"));
  assert.equal(typeof project.slug, "string");
  return withPrisma(async db => {
    const item = await db.boardItem.findFirstOrThrow({
      where: { project: { slug: project.slug }, backlogItem: { key }, discardedAt: null },
      orderBy: { proposedOn: "desc" }, include: { backlogItem: true, run: true, reports: true, events: true },
    });
    const run = item.run;
    assert.ok(run?.closedAt && run.modelWorkRunId, "The assigned run must have completed.");
    const source = await db.agentRun.findFirstOrThrow({ where: {
      id: item.backlogItem.addedByRunId ?? "", projectId: item.projectId, agent: "feature-scout", workRunId: run.modelWorkRunId,
    } });
    const assignment = await db.pipelineWorkRun.findUniqueOrThrow({ where: { id: run.modelWorkRunId } });
    assert.equal(assignment.assignedBoardItemId, item.id);
    assert.ok(source.closedAt);
    const attempts = await db.modelAttempt.findMany({ where: { projectId: item.projectId, runId: { in: [run.id, assignment.id] } }, orderBy: { createdAt: "asc" } });
    const approved = item.events.find(event => event.actor === "human" && event.from === "in_review" && event.to === "implementing");
    assert.ok(approved, "The owner must approve the plan before implementation.");
    for (const [slot, actor, client, model] of [
      ["feature-scout", "feature-scout", "codex", codex], ["assign-work", "work-assigner", "codex", codex],
      ["plan", item.agent, "codex", codex], ["verify", "plan-verifier", "claude", claude], ["implement", item.agent, "codex", codex], ["accept", "main-loop", "codex", codex],
    ]) {
      const finished = attempts.find(attempt => attempt.slot === slot && attempt.actor === actor && attempt.state === "done");
      assert.ok(finished, `Missing completed ${slot}/${actor} attempt.`);
      assert.equal(finished.client, client);
      assert.equal(finished.observedModel, model);
      if (slot === "implement") assert.ok(finished.createdAt >= approved.at);
      if (slot === "verify") assert.ok(finished.endedAt && finished.endedAt <= approved.at);
    }
    const reviews = attempts.filter(attempt => attempt.actor === "plan-verifier" && attempt.state === "done");
    assert.equal(new Set(reviews.map(attempt => attempt.round)).size, reviews.length);
    assert.ok(item.events.some(event => event.note === "pipeline-completed:" + run.id));
    for (const actor of [item.agent, "main-loop"]) {
      const report = item.reports.find(row => row.actor === actor);
      assert.ok(report && /^[a-f0-9]{40}$/.test(report.commit), `Missing committed ${actor} report.`);
      execFileSync("git", ["-C", root, "cat-file", "-e", report.commit + ":" + report.path]);
    }
    return { key, completed: true, codex, claude, verifiedRounds: reviews.length };
  }, database);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verify().catch(error => { console.error(error.message); process.exitCode = 1; });
}
