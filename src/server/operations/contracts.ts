export type ServiceNoticeKind = "announcement" | "maintenance";
export type GuidanceSurface = "projects" | "devices";
export type ServiceNoticeSurface = GuidanceSurface | "both";
export type ServiceNoticeClosure = "cancelled" | "ended";
export type ServiceNoticeState = ServiceNoticeClosure | "expired" | "scheduled" | "upcoming" | "live";
export type ProjectGuide = "guide_off" | "guide_on";
export type MaintenanceLead = "lead_at_start" | "lead_1h" | "lead_24h";

export type ServiceDisplaySettingValues = { project_guide: ProjectGuide; maintenance_lead: MaintenanceLead };
export type ServiceDisplaySettingKey = keyof ServiceDisplaySettingValues;
export type ServiceDisplaySettingValue = ServiceDisplaySettingValues[ServiceDisplaySettingKey];
export type ServiceDisplaySettingView<Key extends ServiceDisplaySettingKey = ServiceDisplaySettingKey> = {
  key: Key;
  defaultValue: ServiceDisplaySettingValues[Key];
  value: ServiceDisplaySettingValues[Key];
  previousValue: ServiceDisplaySettingValues[Key] | null;
  revision: number;
  updatedAt: Date | null;
};
