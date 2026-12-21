import { isServiceNoticeText } from "@/server/operations/api";
import { z } from "zod";

export const noticeActions = ["notice_publish", "notice_cancel", "notice_end"] as const;
export const displayActions = ["setting_update", "setting_restore"] as const;
export const guidanceActions = [...noticeActions, ...displayActions];
export const guidanceHistoryMs = 90 * 86_400_000;
export const noticeStates = ["scheduled", "upcoming", "live", "ended", "cancelled", "expired"] as const;
export const noticeKind = z.enum(["announcement", "maintenance"]);
export const noticeSurface = z.enum(["projects", "devices", "both"]);
export const displaySettingKey = z.enum(["project_guide", "maintenance_lead"]);
export const displaySettingValue = z.enum(["guide_off", "guide_on", "lead_at_start", "lead_1h", "lead_24h"]);
export const noticePublication = z.strictObject({
  action: z.literal("notice_publish"), kind: noticeKind, surface: noticeSurface,
  title: z.string().max(72).refine(value => isServiceNoticeText(value, 72)),
  message: z.string().max(280).refine(value => isServiceNoticeText(value, 280)),
  startsAt: z.iso.datetime({ precision: 3 }).nullable(), endsAt: z.iso.datetime({ precision: 3 }),
});
export const noticeCancellation = z.strictObject({ action: z.literal("notice_cancel"), noticeRef: z.uuidv4() });
export const noticeEnding = z.strictObject({ action: z.literal("notice_end"), noticeRef: z.uuidv4() });
const displayRevision = z.number().int().min(0).max(2147483647);
export const displayUpdate = z.strictObject({
  action: z.literal("setting_update"), key: displaySettingKey, value: displaySettingValue, revision: displayRevision,
});
export const displayRestore = z.strictObject({ action: z.literal("setting_restore"), key: displaySettingKey, revision: displayRevision });

export function isGuidanceAction(action: string): action is typeof guidanceActions[number] {
  return guidanceActions.some(value => value === action);
}
