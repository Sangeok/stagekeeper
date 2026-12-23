import type { Prisma } from "@/generated/prisma/client";
import type {
  MaintenanceLead, ServiceDisplaySettingKey, ServiceDisplaySettingValue, ServiceDisplaySettingValues, ServiceDisplaySettingView,
  ServiceNoticeClosure, ServiceNoticeKind, ServiceNoticeState, ServiceNoticeSurface,
} from "./contracts";

const HOUR_MS = 60 * 60_000;
const NOTICE_LIMIT_MS = 30 * 24 * HOUR_MS;
const LEAD = { lead_at_start: 0, lead_1h: HOUR_MS, lead_24h: 24 * HOUR_MS } satisfies Record<MaintenanceLead, number>;
const DEFAULTS = { project_guide: "guide_off", maintenance_lead: "lead_at_start" } as const satisfies ServiceDisplaySettingValues;
const SURFACES: Record<ServiceNoticeSurface, ServiceNoticeSurface[]> = {
  projects: ["projects", "both"], devices: ["devices", "both"], both: ["projects", "devices", "both"],
};

export function isServiceDisplayValue<Key extends ServiceDisplaySettingKey>(key: Key, value: unknown): value is ServiceDisplaySettingValues[Key];
export function isServiceDisplayValue(key: unknown, value: unknown): value is ServiceDisplaySettingValue;
export function isServiceDisplayValue(key: unknown, value: unknown): value is ServiceDisplaySettingValue {
  if (key === "project_guide") return value === "guide_off" || value === "guide_on";
  return key === "maintenance_lead" && (value === "lead_at_start" || value === "lead_1h" || value === "lead_24h");
}

export async function readServiceDisplaySettingIn<Key extends ServiceDisplaySettingKey>(
  tx: Pick<Prisma.TransactionClient, "serviceDisplaySetting">,
  key: Key,
): Promise<ServiceDisplaySettingView<Key>> {
  const defaultValue = DEFAULTS[key];
  if (!defaultValue) throw new Error("Invalid service display setting");
  const row = await tx.serviceDisplaySetting.findUnique({ where: { key } });
  if (!row) return { key, defaultValue, value: defaultValue, previousValue: null, revision: 0, updatedAt: null };
  const { value, previousValue, revision, updatedAt } = row;
  if (!isServiceDisplayValue(key, value) || !isServiceDisplayValue(key, previousValue) || value === previousValue
    || !Number.isSafeInteger(revision) || revision < 1 || !Number.isFinite(updatedAt?.getTime())) {
    throw new Error("Invalid service display setting");
  }
  return { key, defaultValue, value, previousValue, revision, updatedAt };
}

type NoticeTimes = { visibleFrom: Date; startsAt: Date; endsAt: Date };

export function serviceNoticeStateAt(notice: NoticeTimes & { closure: ServiceNoticeClosure | string | null }, now: Date): ServiceNoticeState {
  if (notice.closure === "cancelled" || notice.closure === "ended") return notice.closure;
  if (now >= notice.endsAt) return "expired";
  if (now < notice.visibleFrom) return "scheduled";
  return now < notice.startsAt ? "upcoming" : "live";
}

export function serviceNoticeWindow(
  input: { kind: ServiceNoticeKind; startsAt: Date | null; endsAt: Date },
  maintenanceLead: MaintenanceLead,
  now: Date,
): NoticeTimes | null {
  const { kind, endsAt } = input;
  const startsAt = input.startsAt ?? now;
  if (kind !== "announcement" && kind !== "maintenance" || !isServiceDisplayValue("maintenance_lead", maintenanceLead)
    || ![now, startsAt, endsAt].every(time => Number.isFinite(time.getTime()))
    || (input.startsAt !== null && startsAt <= now) || endsAt <= startsAt || endsAt.getTime() - now.getTime() > NOTICE_LIMIT_MS) return null;
  const lead = kind === "maintenance" ? LEAD[maintenanceLead] : 0;
  return { visibleFrom: new Date(Math.max(now.getTime(), startsAt.getTime() - lead)), startsAt, endsAt };
}

export function overlappingNoticeSurfaces(surface: ServiceNoticeSurface): ServiceNoticeSurface[] {
  return [...SURFACES[surface]];
}

