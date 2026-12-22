import type { Prisma } from "@/generated/prisma/client";
import { lockProjectOwnerIn, readProjectAccessIn } from "@/server/projects/api";
import { canChange, type ChangeContext } from "./change-context";
import type { ChangePlan, ProjectIntent } from "./settings-policy";

type DB = Prisma.TransactionClient;

async function projectControlFactsIn(tx: DB, memberRef: string, supportId: string) {
  const project = await tx.project.findFirst({
    where: { id: supportId, ownerUserId: memberRef },
    select: {
      runnerPausedAt: true,
      workAutomationPaused: true,
      ownerUser: { select: { restrictedAt: true, memberActionVersion: true, projectAvailabilityVersion: true } },
    },
  });
  if (!project) return null;
  const access = await readProjectAccessIn(tx, supportId);
  return {
    project,
    available: access.available && project.ownerUser.restrictedAt === null,
  };
}

export async function readProjectControlsIn(tx: DB, memberRef: string, supportId: string) {
  const facts = await projectControlFactsIn(tx, memberRef, supportId);
  if (!facts) return null;
  return {
    runnerPaused: facts.project.runnerPausedAt !== null,
    automationPaused: facts.project.workAutomationPaused,
    available: facts.available,
  };
}

export async function lockProjectChangeIn(tx: DB, { memberRef, supportId }: ProjectIntent) {
  await lockProjectOwnerIn(tx, memberRef);
  await tx.$queryRaw`
    SELECT id FROM "Project" WHERE id = ${supportId} AND "ownerUserId" = ${memberRef} FOR UPDATE
  `;
}

export async function planProjectChangeIn(tx: DB, intent: ProjectIntent, context: ChangeContext): Promise<ChangePlan> {
  if (!context.owner || !canChange(context)) return { status: 403 };
  const { memberRef, supportId, action } = intent;
  const facts = await projectControlFactsIn(tx, memberRef, supportId);
  if (!facts) return { status: 404 };
  if (!facts.available) return { status: 409 };
  const runner = action === "project_runner_pause" || action === "project_runner_resume";
  const pause = action === "project_runner_pause" || action === "project_automation_pause";
  const { project } = facts;
  const paused = runner ? project.runnerPausedAt !== null : project.workAutomationPaused;
  if (paused === pause) return { status: 409 };
  const [revision] = await tx.$queryRaw<{ version: string }[]>`
    SELECT xmin::text AS version FROM "Project" WHERE id = ${supportId} AND "ownerUserId" = ${memberRef}
  `;
  if (!revision) return { status: 404 };
  return {
    status: 200,
    impact: { kind: "project", memberRef, supportId, before: paused ? "paused" : "running", after: pause ? "paused" : "running", affected: 1 },
    state: [revision.version, project.ownerUser.memberActionVersion, project.ownerUser.projectAvailabilityVersion],
    async applyIn(db, now) {
      await db.project.update({
        where: { id: supportId, ownerUserId: memberRef },
        data: runner ? { runnerPausedAt: pause ? now : null } : { workAutomationPaused: pause },
      });
    },
  };
}
