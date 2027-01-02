import { randomUUID } from "node:crypto";
import type { Prisma } from "../../src/generated/prisma/client";
import { withPrisma } from "../lib/prisma";
import { validateTestDatabaseUrl } from "../lib/test-database.mjs";
import { DEMO } from "./demo.mjs";

const PLAN_COMMIT = "4f6c2a9e8b1d3c5f7a9e0b2d4c6f8a1e3b5d7c9f";
const MINUTE = 60_000;

type Step = { from: string | null; to: string | null; actor: "human" | "agent"; note?: string };

async function item(tx: Prisma.TransactionClient, projectId: string, userId: string, spec: {
  key: string; title: string; status?: string; steps?: Step[]; removed?: boolean;
  board?: Partial<Prisma.BoardItemUncheckedCreateInput>; run?: { versionId: string; node: string; closed?: boolean };
}) {
  const backlog = await tx.backlogItem.create({ data: {
    projectId, key: spec.key, title: spec.title, area: "web", source: "web",
    ...(spec.removed ? { removedAt: new Date(), removedReason: "done" } : {}),
  } });
  if (!spec.status) return null;
  const started = Date.now() - 90 * MINUTE;
  const board = await tx.boardItem.create({ data: {
    projectId, backlogItemId: backlog.id, agent: "dev", status: spec.status, reason: "Demo data", proposedOn: new Date(started), ...spec.board,
  } });
  for (const [index, step] of (spec.steps ?? []).entries()) {
    await tx.transitionEvent.create({ data: {
      boardItemId: board.id, ...step, actorId: step.actor === "human" ? userId : "demo-agent", channel: step.actor === "human" ? "web" : null,
      at: new Date(started + (index + 1) * 10 * MINUTE),
    } });
  }
  if (spec.run) {
    const run = await tx.pipelineRun.create({ data: {
      boardItemId: board.id, versionId: spec.run.versionId, node: spec.run.node, entryId: randomUUID(), startedBy: userId,
      closedAt: spec.run.closed ? new Date() : null,
    } });
    await tx.boardItem.update({ where: { id: board.id }, data: { currentRunId: run.id } });
  }
  return board;
}

export async function seedDemo(connectionString: string) {
  const url = new URL(validateTestDatabaseUrl(connectionString));
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.href.includes("#") ||
      (url.href.includes("?") && url.search !== "?sslmode=disable")) {
    throw new Error("The demo seed requires a loopback test database with no options except sslmode=disable.");
  }
  return withPrisma(db => db.$transaction(async tx => {
    const [schema] = await tx.$queryRaw<Array<{ space: boolean; scope: boolean }>>`
      SELECT EXISTS (SELECT FROM information_schema.tables
                     WHERE table_schema = 'public' AND table_name = 'ProjectSpace' AND table_type = 'BASE TABLE') AS space,
             EXISTS (SELECT FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'WorkflowInstance' AND column_name = 'projectSpaceId') AS scope
    `;
    if (!schema || schema.space !== schema.scope) throw new Error("Incomplete project-space fixture schema");
    const user = await tx.user.create({ data: { login: DEMO.login, githubId: -1 } });
    await tx.subscription.create({ data: { userId: user.id, plan: "pro" } });
    // App verification database only: distinct catalog metadata with the same
    // approved development contract. This does not seed production or add a runtime.
    const slots = [{ use: "step", slot: "qa", contract: { type: "development", revision: 1 } }];
    await tx.sharedPipelineRecipe.createMany({ data: [
      { recipeId: "demo-editorial-checklist", revision: 1, title: "Editorial handoff check",
        purpose: "Review terminology before a handoff.", tags: ["documentation", "editorial"], slots },
      { recipeId: "demo-handbook-revision", revision: 2, title: "Handbook revision check",
        purpose: "Check citations and accessibility notes.", tags: ["documentation", "quality"], slots },
    ] });
    const announcementInput = {
      changes: [{ statement: "Find a stage by name.", source: "Demo change 12", approval: "Demo review 12", release: "preview" }],
      audience: "Project editors", brandRevision: "Demo guide 1", brandGuidance: "Use plain language.",
    };
    const localWorkspace = await tx.workflowWorkspace.create({ data: { ownerUserId: user.id } });
    const draft = (id: string, requestId: string) => tx.workflowInstance.create({ data: {
      id, workspaceId: localWorkspace.id, requestId,
      recipe: "release-announcement", recipeRevision: 1, version: 1, phase: "review", artifactVersion: 1,
      artifacts: { create: { revision: 1, input: announcementInput, text: "[1] Preview only (not released): supplied change “Find a stage by name.”",
        entries: { create: { version: 1, contract: "announcement-draft", contractRevision: 1, actor: "local-composer", purpose: "compose-draft", choice: "draft" } } } },
    } });
    await draft(DEMO.announcementRunId, "f3e5700a-9134-49d0-842f-46ee8d5f0322");
    if (schema.space) {
      await tx.$executeRaw`INSERT INTO public."ProjectSpace" ("id", "ownerUserId", "name")
        VALUES (${DEMO.projectId}, ${user.id}, ${"Release communications"})`;
      await draft(DEMO.projectAnnouncementId, "beb36a4c-0da9-4fd3-a63f-8d9e1e18ca55");
      const updated = await tx.$executeRaw`UPDATE public."WorkflowInstance" SET "projectSpaceId" = ${DEMO.projectId}
        WHERE "id" = ${DEMO.projectAnnouncementId} AND "workspaceId" = ${localWorkspace.id} AND "projectSpaceId" IS NULL`;
      if (updated !== 1) throw new Error("Expected exactly one scoped demo workflow");
    }
    const project = await tx.project.create({ data: {
      slug: DEMO.slug, name: DEMO.name, repoOwner: DEMO.repoOwner, repo: DEMO.repo, branch: "main", language: "en", ownerUserId: user.id,
    } });
    await tx.workspace.create({ data: { projectId: project.id, wsId: "app", path: ".", agent: "dev", verify: ["npm test"], readOnly: [] } });
    const pipelineId = `default_${project.id}`;
    const nodes = ["plan", "implement", "accept"], gates = ["before-implement"];
    await tx.pipeline.create({ data: {
      id: pipelineId, projectId: project.id, name: "Default", createdBy: user.id,
      definitions: { create: { version: 1, steps: nodes, gates, createdBy: user.id } },
    } });
    await tx.project.update({ where: { id: project.id }, data: { defaultPipelineId: pipelineId } });
    const version = await tx.pipelineVersion.create({ data: { projectId: project.id, pipelineId, version: 1, nodes, gates, format: "slots-v1", createdBy: user.id } });

    await item(tx, project.id, user.id, { key: "K-1", title: "Show order totals in the cart", status: "on_hold", steps: [
      { from: null, to: "proposed", actor: "human" }, { from: "proposed", to: "planning", actor: "human" }, { from: "planning", to: "on_hold", actor: "human", note: "hold" },
    ] });
    await item(tx, project.id, user.id, { key: "K-2", title: "Add search to the catalog", status: "in_review",
      board: { planPath: "docs/plans/K-2.md", planCommit: PLAN_COMMIT, validation: "pass" },
      run: { versionId: version.id, node: "before-implement" },
      steps: [{ from: null, to: "proposed", actor: "human" }, { from: "proposed", to: "planning", actor: "human" }, { from: "planning", to: "in_review", actor: "agent" }] });
    await item(tx, project.id, user.id, { key: "K-3", title: "Fix rounding at checkout", status: "implementing",
      board: { planPath: "docs/plans/K-3.md", planCommit: PLAN_COMMIT, validation: "pass" },
      run: { versionId: version.id, node: "implement" },
      steps: [{ from: null, to: "proposed", actor: "human" }, { from: "proposed", to: "planning", actor: "human" }, { from: "planning", to: "in_review", actor: "agent" }, { from: "in_review", to: "implementing", actor: "human" }] });
    const failed = await item(tx, project.id, user.id, { key: DEMO.itemKey, title: "Email a receipt after purchase", status: "done", removed: true,
      board: { planPath: `docs/plans/${DEMO.itemKey}.md`, planCommit: PLAN_COMMIT, validation: "pass" },
      run: { versionId: version.id, node: "accept" },
      steps: [{ from: null, to: "proposed", actor: "human" }, { from: "proposed", to: "planning", actor: "human" }, { from: "planning", to: "in_review", actor: "agent" }, { from: "in_review", to: "implementing", actor: "human" }, { from: "implementing", to: "done", actor: "agent" }, { from: "done", to: "done", actor: "agent", note: "acceptance-failed" }] });
    await tx.acceptanceFailure.create({ data: { boardItemId: failed!.id, checks: [2], note: "The receipt email is not sent when the cart has a discount.", actorId: "demo-agent" } });
    await item(tx, project.id, user.id, { key: "K-5", title: "Show stock levels on product pages", status: "done", removed: true,
      board: { planPath: "docs/plans/K-5.md", planCommit: PLAN_COMMIT, validation: "pass", acceptedAt: new Date() },
      run: { versionId: version.id, node: "accept", closed: true },
      steps: [{ from: null, to: "proposed", actor: "human" }, { from: "proposed", to: "planning", actor: "human" }, { from: "planning", to: "in_review", actor: "agent" }, { from: "in_review", to: "implementing", actor: "human" }, { from: "implementing", to: "done", actor: "agent" }] });
    await item(tx, project.id, user.id, { key: "K-6", title: "Fix broken footer links", status: "proposed", steps: [{ from: null, to: "proposed", actor: "human" }] });
    const checkedId = `implementation_check_${project.id}`;
    const checkedNodes = ["plan", "implement", "impl-verify", "accept"];
    await tx.pipeline.create({ data: {
      id: checkedId, projectId: project.id, name: "Implementation check", createdBy: user.id,
      definitions: { create: { version: 1, steps: checkedNodes, gates, createdBy: user.id } },
    } });
    const checked = await tx.pipelineVersion.create({ data: { projectId: project.id, pipelineId: checkedId, version: 2, nodes: checkedNodes, gates, format: "slots-v1", createdBy: user.id } });
    const committing = await item(tx, project.id, user.id, { key: "K-8", title: "Save the cart for later", status: "done", removed: true,
      board: { planPath: "docs/plans/K-8.md", planCommit: PLAN_COMMIT, validation: "pass" },
      run: { versionId: checked.id, node: "impl-verify" },
      steps: [{ from: null, to: "proposed", actor: "human" }, { from: "proposed", to: "planning", actor: "human" }, { from: "planning", to: "in_review", actor: "agent" }, { from: "in_review", to: "implementing", actor: "human" }, { from: "implementing", to: "done", actor: "agent" }] });
    const committingRun = await tx.pipelineRun.findFirstOrThrow({ where: { boardItemId: committing!.id } });
    await tx.boardItem.update({ where: { id: committing!.id }, data: { updatedAt: new Date(Date.now() - 35 * MINUTE) } });
    await tx.agentRun.create({ data: {
      projectId: project.id, agent: "impl-verifier", key: "K-8", tokenId: "demo-token", stepId: "impl-verify",
      pipelineRunId: committingRun.id, pipelineEntryId: committingRun.entryId, openedAt: new Date(Date.now() - 32 * MINUTE),
      steps: { create: { stepId: "impl-verify", outcome: "handoff", note: "docs/agents/impl-verifier/K-8.md", accepted: true, at: new Date(Date.now() - 30 * MINUTE) } },
    } });
    await item(tx, project.id, user.id, { key: "K-7", title: "Dark mode for the order history" });
    return { userId: user.id, projectId: project.id };
  }, { timeout: 30_000 }), connectionString);
}
