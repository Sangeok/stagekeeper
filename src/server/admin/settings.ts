import type { AdminOperator, Prisma } from "@/generated/prisma/client";
import { changeContext } from "./change-context";
import { applyChangeIn, hasChangePermission, previewChangeIn, readChangeStatusIn, type SettingsOutcome } from "./change-tickets";
import { readDisplaySettingsIn, readNoticesIn } from "./guidance-read";
import { readMemberControlsIn } from "./member-access";
import { readOperatorsIn } from "./operator-settings";
import { readSettingsRetentionIn } from "./retention";
import { readMemberHistoryIn, readSettingsAuditIn } from "./settings-audit";
import { allowSettingsIn } from "./settings-environment";
import { allowsChange, canReadMemberHistory, manageDisplay, manageNotices, manageOperators, memberChangeActions, readAudit, readPermissions } from "./settings-policy";

export const settingsOperations = [
  "settings/operators", "settings/audit", "settings/retention", "changes/preview", "changes/apply", "changes/status", "members/controls", "members/history",
  "operations/notices", "operations/settings",
] as const;
type SettingsOperation = typeof settingsOperations[number];

export function isSettingsOperation(value: string): value is SettingsOperation {
  return (settingsOperations as readonly string[]).includes(value);
}

export async function accessPermissionsIn(tx: Prisma.TransactionClient, operator: AdminOperator, owner = false) {
  if (owner) return readPermissions(operator.permissions, true);
  const normal = readPermissions(operator.permissions, false);
  const isolated = readPermissions(operator.permissions, true);
  return isolated.length !== normal.length && await allowSettingsIn(tx) ? isolated : normal;
}

function permitsSettingsOperation(action: SettingsOperation, permissions: readonly string[]) {
  if (action === "settings/audit" || action === "settings/retention") return permissions.includes(readAudit);
  if (action === "settings/operators") return permissions.includes(manageOperators);
  if (action === "operations/notices") return permissions.includes(manageNotices);
  if (action === "operations/settings") return permissions.includes(manageDisplay);
  if (action === "members/history") return canReadMemberHistory(permissions);
  if (action === "members/controls") return memberChangeActions.some(change => allowsChange(permissions, change));
  return hasChangePermission(permissions);
}

export async function serveSettingsIn(
  tx: Prisma.TransactionClient,
  action: SettingsOperation,
  actor: AdminOperator,
  session: string,
  sessionDigest: string,
  body: unknown,
  now: Date,
  owner: boolean,
): Promise<SettingsOutcome> {
  if (!permitsSettingsOperation(action, actor.permissions) || !owner && !await allowSettingsIn(tx)) return { status: 403 };
  if (action === "settings/audit") return readSettingsAuditIn(tx, body, now);
  if (action === "settings/retention") return readSettingsRetentionIn(tx, body, now);
  if (action === "members/history") return readMemberHistoryIn(tx, body, now);
  const context = changeContext(actor, session, sessionDigest, now, owner);
  if (action === "members/controls") return readMemberControlsIn(tx, body, context);
  if (action === "operations/notices") return readNoticesIn(tx, body, context);
  if (action === "operations/settings") return readDisplaySettingsIn(tx, body, context);
  if (action === "settings/operators") return readOperatorsIn(tx, body, context);
  if (action === "changes/preview") return previewChangeIn(tx, body, context);
  if (action === "changes/apply") return applyChangeIn(tx, body, context);
  return readChangeStatusIn(tx, body, context);
}
