import { createHmac } from "node:crypto";
import type { AdminOperator } from "@/generated/prisma/client";
import { otpCredentials, otpReady } from "./otp";
import { digest } from "./proof";
import { localChangeActions, localMemberRefs, localOperatorIds } from "./settings-environment";

export type ChangeContext = ReturnType<typeof changeContext>;

export function changeContext(actor: AdminOperator, session: string, now: Date) {
  return {
    actor, now, sessionDigest: digest(session), keys: otpCredentials(),
    operatorIds: localOperatorIds(), memberRefs: localMemberRefs(process.env.ADMIN_LOCAL_MEMBER_REFS),
    deletionRefs: localMemberRefs(process.env.ADMIN_LOCAL_DELETE_MEMBER_REFS), actions: localChangeActions(),
    changeKey: createHmac("sha256", Buffer.from(session, "base64url")).update("stagekeeper-admin-change-ticket").digest(),
  };
}

export function canChange(context: ChangeContext) {
  return context.operatorIds.has(context.actor.githubId) && otpReady(context.keys, context.actor.githubId);
}
