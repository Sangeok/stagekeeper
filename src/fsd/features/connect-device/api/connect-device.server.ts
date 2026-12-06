"use server";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { decideConnectRequest as decideIn, findConnectRequest as findIn } from "@/server/tokens/api";
import { limitConnectCode } from "@/server/usage/api.server";
import { type ConnectAnswer, type ConnectDecision, type ConnectLookup, connectFailure } from "../model/connect-request";

export async function findConnectRequest(code: string): Promise<ConnectLookup> {
  const { userId } = await requireUser();
  if (typeof code !== "string") return connectFailure({ reason: "no-match" });
  const result = await findIn(prisma, limitConnectCode, { userId, code }, new Date());
  return result.ok ? { ok: true, request: result.item } : connectFailure(result);
}

export async function decideConnectRequest(code: string, decision: ConnectDecision): Promise<ConnectAnswer> {
  const { userId } = await requireUser();
  if (typeof code !== "string") return connectFailure({ reason: "no-match" });
  const result = await decideIn(prisma, limitConnectCode, { userId, code, decision }, new Date());
  return result.ok ? { ok: true, decision } : connectFailure(result);
}
