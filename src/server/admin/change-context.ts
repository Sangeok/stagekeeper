import { createHmac } from "node:crypto";
import type { AdminOperator } from "@/generated/prisma/client";
import { otpCredentials, otpReady } from "./otp";
import { ownerAuthentication, ownerCandidateIds } from "./owner-policy";
import { changeActions } from "./settings-policy";
import { localChangeActions, localMemberRefs, localOperatorIds } from "./settings-environment";

export type ChangeContext = ReturnType<typeof changeContext>;

export function changeContext(actor: AdminOperator, session: string, sessionDigest: string, now: Date, owner: boolean) {
  return {
    actor, now, sessionDigest, owner, confirmationMode: owner ? ownerAuthentication(actor) : null, keys: otpCredentials(),
    operatorIds: owner ? new Set([actor.githubId, ...ownerCandidateIds()]) : localOperatorIds(), memberRefs: localMemberRefs(process.env.ADMIN_LOCAL_MEMBER_REFS),
    deletionRefs: localMemberRefs(process.env.ADMIN_LOCAL_DELETE_MEMBER_REFS), actions: owner ? changeActions : localChangeActions(),
    changeKey: createHmac("sha256", Buffer.from(session, "base64url")).update("stagekeeper-admin-change-ticket").digest(),
  };
}

export function canChange(context: ChangeContext) {
  if (context.owner) return context.confirmationMode === "github" || context.confirmationMode === "totp" && otpReady(context.keys, context.actor.githubId);
  return context.operatorIds.has(context.actor.githubId) && otpReady(context.keys, context.actor.githubId);
}
