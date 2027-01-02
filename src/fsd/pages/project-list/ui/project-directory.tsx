import Link from "next/link";
import { connectionLabel, type ProjectSummary } from "@/fsd/entities/project-space";
import { pageAfter, projectHomePath, projectsPath } from "@/fsd/shared/routes/projects";

export function ProjectDirectory({ page }: { page: { items: ProjectSummary[]; nextCursor: string | null } }) {
  return <section aria-label="Project directory" className="grid gap-2">
    <h2 className="text-title font-medium">Project directory</h2>
    <p className="text-sm text-quiet">Open a project to see its work and results.</p>
    {page.items.length ? <ul className="divide-y divide-rule rounded-lg border border-rule bg-paper">
      {page.items.map(project => <li key={project.id}><Link className="grid gap-1 px-4 py-3 hover:bg-field" href={projectHomePath(project.id)}>
        <span className="font-medium [overflow-wrap:anywhere]">{project.name}</span><span className="text-sm text-quiet">{connectionLabel[project.connection]}</span>
      </Link></li>)}
    </ul> : <p className="text-sm">No projects on this page.</p>}
    {page.nextCursor && <Link className="text-sm text-mine" href={pageAfter(projectsPath(), page.nextCursor)}>Next projects</Link>}
  </section>;
}
