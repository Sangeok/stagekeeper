import "server-only";
import { limitProjectRequest } from "@/server/usage/api.server";
import { prisma } from "@/server/db";
import { projectAccess, projectForUser } from "@/server/projects/api.server";
import * as board from "@/server/pipeline/api.server";
import { nextFor } from "@/server/pipeline/api";
import { createOwnerGate } from "./owner-gate";
import type { OwnerToolDeps } from "./owner-tools";

export const prismaOwnerToolDeps: OwnerToolDeps = {
  requestLimit: limitProjectRequest,
  gate: createOwnerGate({ latestRow: board.latestRowFor, gate: board.gate, advice: (projectId, key) => nextFor(prisma, projectId, key) }),
  access: (projectId) => projectAccess(projectId),
  projectFor: projectForUser,
};
