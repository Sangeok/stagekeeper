export type ReleaseChange = { statement: string; source: string; approval: string; release: "preview" };
export type AnnouncementInputs = { changes: readonly ReleaseChange[]; audience: string; brandRevision: string; brandGuidance: string };
export type AnnouncementPhase = "review" | "changes" | "approval" | "approved";
export type AnnouncementSummary = { id: string; version: number; phase: AnnouncementPhase; title?: string };
export type AnnouncementView = AnnouncementSummary & {
  artifactVersion: number;
  draftedBy: "local-composer" | "owner";
  grounded: boolean;
  input: AnnouncementInputs;
  text: string;
  review: { choice: string; note: string } | null;
  decision: { choice: string; note: string } | null;
};
export const phaseLabels: Record<AnnouncementPhase, string> = {
  review: "Needs review", changes: "Changes requested", approval: "Waiting for owner approval", approved: "Approved for download",
};
export type FormAction = (previous: string | null, form: FormData) => Promise<string | null>;
