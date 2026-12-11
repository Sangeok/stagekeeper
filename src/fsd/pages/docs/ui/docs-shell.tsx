import type { ReactElement, ReactNode } from "react";

import { SiteFooter } from "@/fsd/widgets/site-footer";
import { SiteHeader } from "@/fsd/widgets/site-header";
import { projectsPath } from "@/fsd/shared/routes/projects";
import { ButtonLink } from "@/fsd/shared/ui/button";

export function DocsShell({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="flex min-h-screen flex-1 flex-col">
      <a href="#docs-content" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-paper focus:px-4 focus:py-3 focus:text-ink focus:outline-2 focus:outline-mine">
        Skip to content
      </a>
      <SiteHeader width="docs">
        <ButtonLink href={projectsPath()} prefetch={false} variant="mine" size="sm">Open Stagekeeper</ButtonLink>
      </SiteHeader>
      {children}
      <SiteFooter width="docs" />
    </div>
  );
}
