import "server-only";
import { headers } from "next/headers";
import { after } from "next/server";
import { prisma } from "@/server/db";
import { createAutomaticOperationsCheck } from "./automatic-check";
import { checkOperations } from "./check";
import { localOperationsTarget } from "./environment";
import { createOperationObserver } from "./observation";
import { recordOperation } from "./storage";
import { canShowServiceGuidance, handleServiceGuidance } from "./guidance-request";

export type { OperationArea } from "./observation";

const checkAfterRequest = createAutomaticOperationsCheck(target => checkOperations(prisma, target));

export const observeOperation = createOperationObserver({
  target: () => localOperationsTarget(process.env),
  monotonic: () => performance.now(),
  now: () => new Date(),
  afterResponse: after,
  frameworkHost: async () => (await headers()).get("host"),
  recordAndCheck: async (target, sample) => {
    const database = await recordOperation(prisma, target, sample);
    if (database) await checkAfterRequest(database, target);
  },
});

export async function checkLocalOperations(options: { prune?: boolean } = {}) {
  const target = localOperationsTarget(process.env);
  return target ? checkOperations(prisma, target, options.prune) : null;
}

export function serviceGuidanceEnabled(): Promise<boolean> {
  return canShowServiceGuidance(prisma, process.env, headers);
}

export function serviceGuidanceResponse(request: Request, authenticate: Parameters<typeof handleServiceGuidance>[3]): Promise<Response> {
  return handleServiceGuidance(prisma, process.env, request, authenticate);
}
