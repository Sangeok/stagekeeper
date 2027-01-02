export type ProjectSummary = { id: string; name: string; slug: string | null; connection: "connected" | "disconnected" | "none" };
export const connectionLabel: Record<ProjectSummary["connection"], string> = {
  none: "No repository", connected: "Connected to GitHub", disconnected: "Repository disconnected",
};
