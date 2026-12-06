export type DeviceRow = {
  id: string;
  label: string;
  deviceOs: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  usageTrackingStartedAt: Date | null;
  sessionApprovals: boolean;
};
