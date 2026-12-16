export const SITE_PATHS = {
  pricing: "/pricing",
  privacy: "/privacy",
  terms: "/terms",
} as const;

export const LANDING_RECORDING_ANCHORS = {
  acceptanceRetry: "recording-acceptance-retry",
  acceptedRecord: "recording-accepted-record",
} as const;

export type SitePageId = keyof typeof SITE_PATHS;

export function sitePath(id: SitePageId): string {
  return SITE_PATHS[id];
}
