import { docsPath, type DocsId } from "@/fsd/shared/routes/docs";

type DocsPage = {
  id: DocsId;
  path: string;
  nav: string;
  title: string;
  description: string;
};

export const DOCS_PAGES = [
  {
    id: "overview",
    path: docsPath("overview"),
    nav: "Overview",
    title: "Stagekeeper docs — Pipeline and records for Claude Code",
    description: "Learn how Stagekeeper connects Claude Code to a development pipeline, approval gates, and records in your own repository.",
  },
  {
    id: "getting-started",
    path: docsPath("getting-started"),
    nav: "Get started",
    title: "Set up Stagekeeper for Claude Code",
    description: "Connect a repository to Stagekeeper, install the Claude Code plugin, and run your first backlog item.",
  },
  {
    id: "automation",
    path: docsPath("automation"),
    nav: "Automation",
    title: "Automate your Stagekeeper backlog with Claude Code",
    description: "Run backlog items in a connected GitHub repository with Claude Code. See what runs automatically and when the pipeline waits for you.",
  },
  {
    id: "approval-gates",
    path: docsPath("approval-gates"),
    nav: "Approval gates",
    title: "Approval gates for Claude Code",
    description: "Choose where Claude Code waits for approval, edit pipelines, and open gates in the Inbox or from your own session.",
  },
  {
    id: "security",
    path: docsPath("security"),
    nav: "Security",
    title: "Device connections and agent permissions",
    description: "How connected devices, session approvals and disconnecting a device work.",
  },
] as const satisfies readonly DocsPage[];

export function getDocsPage(id: DocsId): DocsPage {
  const page = DOCS_PAGES.find((entry) => entry.id === id);
  if (!page) throw new Error(`Unknown docs page: ${id}`);
  return page;
}
