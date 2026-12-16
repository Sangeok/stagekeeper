import { LANDING_RECORDING_ANCHORS } from "@/fsd/shared/routes/site";

const CLIP_STORE = "https://a8dhjssaqurnex3t.public.blob.vercel-storage.com/landing/v1";

export type LandingClip = {
  file: string;
  title: string;
  body: string;
  note?: string;
  anchor?: string;
  label: string;
};

export const LANDING_CLIPS: readonly LandingClip[] = [
  {
    file: "1-agents-work-in-your-repository",
    title: "Runs in your repository.",
    body: "Claude Code runs the agents in your repository. Plans and reports are committed alongside your code; Stagekeeper keeps their references.",
    label: "Screen recording: dev writes the plan in Claude Code while the board shows Agents are working",
  },
  {
    file: "2-you-set-the-rules",
    title: "Agents can't approve themselves.",
    body: "Where a gate exists, you open it. Work agents cannot open gates or change the pipeline.",
    note: "Example: adding a gate on Pro or Max.",
    label: "Screen recording: a gate is added on the Pipeline tab, then Approve implementation is pressed in the Inbox",
  },
  {
    file: "3-acceptance-always-runs",
    anchor: LANDING_RECORDING_ANCHORS.acceptanceRetry,
    title: "A failed check stops the item.",
    body: "When an acceptance check fails, the item waits for you. Run acceptance again, or reopen the work.",
    label: "Screen recording: an item with failed acceptance, then Run acceptance again",
  },
  {
    file: "4-every-step-leaves-a-record",
    anchor: LANDING_RECORDING_ANCHORS.acceptedRecord,
    title: "No pass without a record.",
    body: "Follow each item's plans, approvals, and reports. Verified and Accepted appear only when their supporting records exist.",
    label: "Screen recording: an accepted item with every step checked, its documents and its history",
  },
];

export function clipVideoUrl(clip: LandingClip): string {
  return `${CLIP_STORE}/${clip.file}.mp4`;
}

export function clipPosterUrl(clip: LandingClip): string {
  return `${CLIP_STORE}/${clip.file}.jpg`;
}
