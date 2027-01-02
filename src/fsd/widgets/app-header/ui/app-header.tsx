import Link from "next/link";

import type { Plan } from "@harness/shared/plans/limits.mjs";
import { planLabel } from "@/fsd/entities/account-plan";
import { billingPath } from "@/fsd/shared/routes/billing";
import { projectPath } from "@/fsd/shared/routes/project";
import { newProjectPath, projectsPath, projectHomePath } from "@/fsd/shared/routes/projects";
import { accountPath } from "@/fsd/shared/routes/account";
import { devicesPath } from "@/fsd/shared/routes/devices";
import { SettingsTabs, type SettingsTab } from "./settings-tabs";

export type HeaderProject = { id?: string; slug: string | null; name: string };

export function AppHeader({
  login,
  project,
  projects = [],
  plan,
  settingsTab,
  restricted = false,
}: {
  login: string;
  project?: HeaderProject;
  projects?: HeaderProject[];
  plan?: Plan;
  settingsTab?: SettingsTab;
  restricted?: boolean;
}) {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex w-full max-w-app flex-wrap items-center gap-x-2.5 gap-y-1.5 px-5 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link href={restricted ? accountPath() : projectsPath()} className="font-semibold">
            Stagekeeper
          </Link>
          {settingsTab && (
            <>
              <span aria-hidden="true" className="text-edge">/</span>
              Settings
            </>
          )}
          {!restricted && project !== undefined ? (
            <>
              <span aria-hidden="true" className="text-edge">
                /
              </span>
              <ProjectSwitcher current={project} projects={projects} />
            </>
          ) : null}
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-2.5">
          {!restricted && !settingsTab && (
            <Link href={devicesPath()} className="text-xs text-quiet hover:text-ink">
              Devices
            </Link>
          )}
          {plan !== undefined ? (
            <Link
              href={billingPath()}
              className="rounded-full border border-rule px-2 py-0.5 text-xs text-quiet hover:bg-field"
            >
              {planLabel(plan)}
            </Link>
          ) : null}
          <Link href={accountPath()} title="Account" className="flex min-w-0 items-center gap-2 text-xs text-quiet hover:text-ink">
            {!settingsTab && <span>Settings</span>}
            <span className="truncate font-mono">{login}</span>
          </Link>
        </div>
      </div>
      {settingsTab && <SettingsTabs active={settingsTab} restricted={restricted} />}
    </header>
  );
}

function ProjectSwitcher({ current, projects }: { current: HeaderProject; projects: HeaderProject[] }) {
  const others = projects.filter((p) => p.id && current.id ? p.id !== current.id : p.slug !== current.slug);
  return (
    <details className="relative -ml-1.5 min-w-0">
      <summary className="inline-flex max-w-full cursor-pointer list-none items-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 font-mono text-sm hover:border-rule hover:bg-paper [&::-webkit-details-marker]:hidden">
        <span className="truncate">{current.name}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="shrink-0 text-quiet">
          <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </summary>
      <ul className="absolute left-0 top-full z-40 mt-1 w-max min-w-44 max-w-[min(20rem,calc(100vw-10.5rem))] rounded-lg border border-edge bg-paper py-1 text-sm sm:min-w-52">
        <li aria-current="true" className="flex items-baseline gap-3 px-3 py-1.5">
          <span title={current.name} className="min-w-0 truncate font-mono text-sm">{current.name}</span>
          <span className="ml-auto shrink-0 text-xs text-quiet">Current</span>
        </li>
        {current.id && <li>
          <Link href={projectHomePath(current.id)} className="block px-3 py-1.5 hover:bg-field">Project overview</Link>
        </li>}
        {others.map((p) => (
          <li key={p.id ?? p.slug}>
            <Link href={p.id ? projectHomePath(p.id) : p.slug ? projectPath(p.slug) : projectsPath()} title={p.name} className="block truncate px-3 py-1.5 font-mono text-sm hover:bg-field">
              {p.name}
            </Link>
          </li>
        ))}
        <li aria-hidden="true" className="my-1 border-t border-rule" />
        <li>
          <Link href={projectsPath()} className="block px-3 py-1.5 hover:bg-field">
            All projects
          </Link>
        </li>
        <li>
          <Link href={newProjectPath()} data-usage-action="new_project" className="block px-3 py-1.5 hover:bg-field">
            New project
          </Link>
        </li>
      </ul>
    </details>
  );
}
