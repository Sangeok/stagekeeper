import Link from "next/link";
import { connectionLabel, type ProjectSummary } from "@/fsd/entities/project-space";
import { projectPath } from "@/fsd/shared/routes/project";
import { pageAfter, projectAnnouncementPath, projectHomePath, projectsPath } from "@/fsd/shared/routes/projects";

type Phase = "review" | "approval" | "changes" | "approved";
const phases: Record<Phase, string> = { review: "Needs review", changes: "Changes requested", approval: "Approval step", approved: "Open result to verify approval" };
type Result = { id: string; title: string; phase: Phase; createdAt: Date; draftedBy: string; hasResult: boolean };
export function ProjectHomePage({ project, results }: { project: ProjectSummary; results: { items: Result[]; nextCursor: string | null } }) {
  return <main className="mx-auto grid w-full max-w-app gap-5 px-5 py-8">
    <Link href={projectsPath()} className="text-sm text-mine">All projects</Link>
    <div className="grid gap-1"><h1 className="text-heading [overflow-wrap:anywhere]">{project.name}</h1><p className="text-sm text-quiet">{connectionLabel[project.connection]}</p></div>
    {project.slug && <nav aria-label="Development" className="flex flex-wrap gap-4 text-mine">
      <Link href={projectPath(project.slug)}>Open board</Link><Link href={projectPath(project.slug, "/history")}>Development history</Link>
    </nav>}
    <section aria-label="Work and results" className="grid gap-2 rounded-lg border border-rule bg-paper p-4">
      <h2 className="text-title font-medium">Work and results</h2>
      {results.items.length ? <ul className="grid gap-3">{results.items.map(run => <li key={run.id} className="grid gap-1">
        <Link href={projectAnnouncementPath(project.id, run.id)} className="text-mine [overflow-wrap:anywhere]">{run.title}</Link>
        <p className="text-sm text-quiet">Release announcement · {phases[run.phase]} · {run.draftedBy === "local-composer" ? "Assembled from your inputs" : "Saved by you"}</p>
        <p className="text-xs text-quiet"><time dateTime={run.createdAt.toISOString()}>{run.createdAt.toISOString().slice(0,10)}</time> · {run.hasResult ? "Saved draft" : "No result yet"}</p>
      </li>)}</ul> : <p className="text-sm text-quiet">No result yet. Results saved to this project will appear here.</p>}
      {results.nextCursor && <Link href={pageAfter(projectHomePath(project.id), results.nextCursor)} className="text-sm text-mine">Next results</Link>}
    </section>
  </main>;
}
