import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { isServiceDisplayValue } from "@/server/operations/api";
import {
  displayRestore, displaySettingKey, displaySettingValue, displayUpdate, guidanceActions,
  noticeCancellation, noticeEnding, noticeKind, noticePublication, noticeStates, noticeSurface,
} from "./guidance-policy";

const support = ["members.list", "members.read", "members.projects", "projects.read", "members.milestones", "pipelines.read"];
const analyst = ["analytics.read", "pipelines.metrics"];
const billing = ["billing.metrics"];
const billingSupport = ["members.list", "members.read", "members.billing"];
const operations = ["operations.read"];
const auditor = ["audit.read"];
const accountManager = [
  ...support, "members.history", "members.device.revoke", "members.sessions.end", "members.plan", "members.restrict", "members.restore",
];
const knownReadPermissions = new Set([...support, ...analyst, ...billing, ...billingSupport, ...operations]);

export const manageOperators = "operators.manage";
export const readAudit = "audit.read";
export const readMemberHistory = "members.history";
export const manageNotices = "operations.notices";
export const manageDisplay = "operations.settings";
const memberPermissions = ["members.list", "members.read"];
export const rolePermissions = {
  support,
  analyst,
  billing,
  billing_support: billingSupport,
  operations,
  auditor,
  account_manager: accountManager,
  admin: [...new Set([
    ...analyst, ...billing, ...billingSupport, ...operations, ...auditor, ...accountManager,
    manageOperators, "members.delete", manageNotices, manageDisplay,
  ])],
};

const roleSchema = z.enum(rolePermissionsShape());
function rolePermissionsShape() {
  return Object.keys(rolePermissions) as [Role, ...Role[]];
}
type Role = keyof typeof rolePermissions;
const roles = roleSchema.options;

export function containsPermissions(owned: readonly string[], requested: readonly string[]) {
  return requested.every(permission => owned.includes(permission));
}

export function operatorRole(permissions: readonly string[]): Role | "custom" {
  const unique = [...new Set(permissions)];
  return roles.find(role => rolePermissions[role].length === unique.length && containsPermissions(unique, rolePermissions[role]))
    ?? "custom";
}

export function assignableRoles(permissions: readonly string[]) {
  return roles.filter(role => containsPermissions(permissions, rolePermissions[role]));
}

export function readPermissions(permissions: readonly string[], settings: boolean) {
  const canReadMember = containsPermissions(permissions, memberPermissions);
  return [...new Set(permissions)].filter(permission =>
    knownReadPermissions.has(permission) || settings && (
      permission === manageOperators || permission === readAudit || permission === manageNotices || permission === manageDisplay
      || canReadMember && (permission === readMemberHistory || memberChangePermissions.includes(permission))
    ),
  );
}

export const operatorIdSchema = z.number().int().min(1).max(2147483647);
export const pageSize = 20;
const page = z.number().int().min(1).max(1_000_000);
export const memberRefSchema = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
const scopedRef = z.string().regex(/^[a-f0-9]{32}$/);
export const planSchema = z.enum(["free", "pro", "max"]);
export const accountStatusSchema = z.enum(["active", "restricted"]);
export function accountStatus(restrictedAt: Date | null) {
  return restrictedAt === null ? "active" : "restricted";
}
export const operatorListSchema = z.strictObject({ page });
export const auditListSchema = z.strictObject({ page, filter: z.enum(["changes", "sensitive", "denied"]) });
const memberPageSchema = z.strictObject({ memberRef: memberRefSchema, page });
export const memberControlsSchema = memberPageSchema.extend({ includeAccount: z.literal(true).optional() });
export const memberHistoryReasons = ["change_review", "security_review"] as const;
export const memberHistorySchema = memberPageSchema.extend({ reasonCode: z.enum(memberHistoryReasons) });

export function resolvedPage(page: number, total: number) {
  return Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
}

const operatorChangeReasons = {
  operator_register: ["onboarding"],
  operator_role: ["duty_change"],
  operator_revoke: ["offboarding", "security"],
  operator_session_end: ["security", "session_support"],
} as const;
const memberAccessReasons = {
  member_device_revoke: ["connection_support", "security"],
  member_sessions_end: ["session_support", "security"],
  member_plan_change: ["plan_correction", "support_grant"],
} as const;
const memberAccountReasons = {
  member_restrict: ["security", "terms_review"],
  member_restore: ["review_complete", "restriction_error"],
  member_delete: ["verified_request"],
} as const;
const memberChangeReasons = { ...memberAccessReasons, ...memberAccountReasons };
const guidanceChangeReasons = {
  notice_publish: ["service_update", "planned_maintenance"],
  notice_cancel: ["schedule_change"],
  notice_end: ["notice_complete"],
  setting_update: ["display_change"],
  setting_restore: ["restore_previous"],
} as const;
const projectChangeReasons = {
  project_runner_pause: ["execution_support"],
  project_runner_resume: ["execution_support"],
  project_automation_pause: ["execution_support"],
  project_automation_resume: ["execution_support"],
} as const;
const changeReasons = { ...operatorChangeReasons, ...memberChangeReasons, ...guidanceChangeReasons, ...projectChangeReasons };
type OperatorAction = keyof typeof operatorChangeReasons;
type MemberAction = keyof typeof memberChangeReasons;
type ChangeAction = keyof typeof changeReasons;
export const operatorChangeActions = Object.keys(operatorChangeReasons) as OperatorAction[];
export const memberChangeActions = Object.keys(memberChangeReasons) as MemberAction[];
export const memberAccessActions = Object.keys(memberAccessReasons) as (keyof typeof memberAccessReasons)[];
export const memberAccountActions = Object.keys(memberAccountReasons) as (keyof typeof memberAccountReasons)[];
export const changeActions = Object.keys(changeReasons) as [ChangeAction, ...ChangeAction[]];
export const changeActionSchema = z.enum(changeActions);
export const projectChangeActions = Object.keys(projectChangeReasons) as (keyof typeof projectChangeReasons)[];
const changePermissions: Readonly<Record<ChangeAction, string>> = {
  operator_register: manageOperators,
  operator_role: manageOperators,
  operator_revoke: manageOperators,
  operator_session_end: manageOperators,
  member_device_revoke: "members.device.revoke",
  member_sessions_end: "members.sessions.end",
  member_plan_change: "members.plan",
  member_restrict: "members.restrict",
  member_restore: "members.restore",
  member_delete: "members.delete",
  notice_publish: manageNotices,
  notice_cancel: manageNotices,
  notice_end: manageNotices,
  setting_update: manageDisplay,
  setting_restore: manageDisplay,
  project_runner_pause: "projects.read",
  project_runner_resume: "projects.read",
  project_automation_pause: "projects.read",
  project_automation_resume: "projects.read",
};
const memberChangePermissions = memberChangeActions.map(action => changePermissions[action]);

export function allowsChange(permissions: readonly string[], action: ChangeAction, owner = false) {
  if (projectChangeActions.some(value => value === action))
    return owner && containsPermissions(permissions, [...memberPermissions, "members.projects", "projects.read"]);
  return permissions.includes(changePermissions[action])
    && (!memberChangeActions.some(value => value === action) || containsPermissions(permissions, memberPermissions));
}

export function canReadMemberHistory(permissions: readonly string[]) {
  return permissions.includes(readMemberHistory) && containsPermissions(permissions, memberPermissions);
}

const changeReasonSchema = z.enum([
  "onboarding", "duty_change", "offboarding", "security", "session_support", "connection_support", "plan_correction", "support_grant",
  "terms_review", "review_complete", "restriction_error", "verified_request",
  "execution_support", "service_update", "planned_maintenance", "schedule_change", "notice_complete", "display_change", "restore_previous",
]);
const verification = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
  .refine(value => Buffer.from(value, "base64url").toString("base64url") === value);
const intent = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("operator_register"), operatorId: operatorIdSchema, role: roleSchema }),
  z.strictObject({ action: z.literal("operator_role"), operatorId: operatorIdSchema, role: roleSchema }),
  z.strictObject({ action: z.literal("operator_revoke"), operatorId: operatorIdSchema }),
  z.strictObject({
    action: z.literal("operator_session_end"),
    operatorId: operatorIdSchema,
    sessionRef: scopedRef,
  }),
  z.strictObject({ action: z.literal("member_device_revoke"), memberRef: memberRefSchema, deviceRef: scopedRef }),
  z.strictObject({ action: z.literal("member_sessions_end"), memberRef: memberRefSchema }),
  z.strictObject({ action: z.literal("member_plan_change"), memberRef: memberRefSchema, plan: planSchema }),
  z.strictObject({ action: z.literal("member_restrict"), memberRef: memberRefSchema }),
  z.strictObject({ action: z.literal("member_restore"), memberRef: memberRefSchema }),
  z.strictObject({ action: z.literal("member_delete"), memberRef: memberRefSchema, confirmGithubId: operatorIdSchema, verification }),
  z.strictObject({ action: z.literal("project_runner_pause"), memberRef: memberRefSchema, supportId: memberRefSchema }),
  z.strictObject({ action: z.literal("project_runner_resume"), memberRef: memberRefSchema, supportId: memberRefSchema }),
  z.strictObject({ action: z.literal("project_automation_pause"), memberRef: memberRefSchema, supportId: memberRefSchema }),
  z.strictObject({ action: z.literal("project_automation_resume"), memberRef: memberRefSchema, supportId: memberRefSchema }),
  noticePublication, noticeCancellation, noticeEnding, displayUpdate, displayRestore,
]);
const preview = z.strictObject({ intent, reasonCode: changeReasonSchema });
const requestId = z.uuidv4();
export const statusSchema = z.strictObject({ requestId });

type ChangeIntent = z.infer<typeof intent>;
export type OperatorIntent = Extract<ChangeIntent, { operatorId: number }>;
export type ProjectIntent = Extract<ChangeIntent, { supportId: string }>;
export type MemberIntent = Exclude<Extract<ChangeIntent, { memberRef: string }>, ProjectIntent>;
export type GuidanceIntent = Extract<ChangeIntent, { action: typeof guidanceActions[number] }>;
export type ChangeInput = z.infer<typeof preview>;
export type MemberPlan = z.infer<typeof planSchema>;
export type OperatorImpact = {
  kind: "operator";
  operatorId: number;
  before: Role | "custom" | "inactive" | "absent" | "active";
  after: Role | "inactive" | "ended";
  affected: number;
};
type MemberImpact = { kind: "member"; memberRef: string; affected: number; openRuns: number } & (
  { before: "active"; after: "ended"; deviceRef: string | null; runners: number; pending: number; web: boolean }
  | { before: MemberPlan; after: MemberPlan; availableBefore: number; availableAfter: number }
  | { before: ReturnType<typeof accountStatus>; after: ReturnType<typeof accountStatus> | "deleted"; runners: number; pending: number; web: true; projects?: number }
);
export type ProjectImpact = { kind: "project"; memberRef: string; supportId: string; before: "paused" | "running"; after: "paused" | "running"; affected: 1 };
type NoticeState = typeof noticeStates[number];
export type NoticeImpact = {
  kind: "notice";
  noticeRef: string | null;
  noticeKind: z.infer<typeof noticeKind>;
  surface: z.infer<typeof noticeSurface>;
  title: string;
  message: string;
  visibleFrom: Date | null;
  startsAt: Date | null;
  endsAt: Date;
  before: NoticeState | "absent";
  after: NoticeState;
  affected: number;
};
type DisplayImpact = {
  kind: "setting";
  key: z.infer<typeof displaySettingKey>;
  before: z.infer<typeof displaySettingValue>;
  after: z.infer<typeof displaySettingValue>;
  revision: number;
  affected: 1;
};
export type ChangePlan =
  | { status: 403 | 404 | 409 }
  | {
    status: 200;
    impact: OperatorImpact | MemberImpact | ProjectImpact | NoticeImpact | DisplayImpact;
    state: unknown;
    validUntil?: Date;
    confirmationExpiresAt?: Date;
    applyIn(tx: Prisma.TransactionClient, now: Date): Promise<void | boolean>;
  };

export function allowedChangeReason(action: ChangeIntent["action"], reason: string) {
  return (changeReasons[action] as readonly string[]).includes(reason);
}

function validChange({ intent, reasonCode }: ChangeInput) {
  if (!allowedChangeReason(intent.action, reasonCode)) return false;
  if (intent.action === "notice_publish")
    return reasonCode === (intent.kind === "maintenance" ? "planned_maintenance" : "service_update");
  return intent.action !== "setting_update" || isServiceDisplayValue(intent.key, intent.value);
}
export const previewSchema = preview.refine(validChange);
export const applySchema = preview.extend({
  requestId, confirmed: z.literal(true), otp: z.string().regex(/^\d{6}$/).optional(),
}).refine(validChange);

const operatorAuditSummaries = new Set<string>([...roles, "inactive", "absent", "active", "ended"]);
const noticeAuditSummaries = new Set<string>(["absent", ...noticeStates]);

export function auditSummary(action: unknown, value: string | null) {
  const known = changeActionSchema.safeParse(action).data;
  if (!known || value === null) return null;
  if (projectChangeActions.some(action => action === known)) return value === "paused" || value === "running" ? value : null;
  if (known === "member_plan_change") return planSchema.safeParse(value).data ?? null;
  if (known === "member_sessions_end" || known === "member_device_revoke")
    return value === "active" || value === "ended" ? value : null;
  if (known === "member_restrict" || known === "member_restore") return accountStatusSchema.safeParse(value).data ?? null;
  if (known === "member_delete") return value === "deleted" ? value : accountStatusSchema.safeParse(value).data ?? null;
  if (known === "notice_publish" || known === "notice_cancel" || known === "notice_end")
    return noticeAuditSummaries.has(value) ? value : null;
  if (known === "setting_update" || known === "setting_restore") return displaySettingValue.safeParse(value).data ?? null;
  return operatorAuditSummaries.has(value) ? value : null;
}
