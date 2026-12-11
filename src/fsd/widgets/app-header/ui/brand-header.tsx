import Link from "next/link";
import type { ReactElement } from "react";

import { projectsPath } from "@/fsd/shared/routes/projects";

export function BrandHeader(): ReactElement {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex w-full max-w-app items-center px-5 py-3">
        <Link href={projectsPath()} className="font-semibold">
          Stagekeeper
        </Link>
      </div>
    </header>
  );
}
