import Link from "next/link";
import type { ReactElement } from "react";

import { projectsPath } from "@/fsd/shared/routes/projects";
import { BrandHeader } from "@/fsd/widgets/app-header";

export function NotFoundPage(): ReactElement {
  return (
    <>
      <BrandHeader />
      <main className="mx-auto flex w-full max-w-app flex-col gap-2 px-5 pt-9 pb-14">
        <h1 className="text-heading">Not found.</h1>
        <p className="text-sm text-quiet">This page doesn&apos;t exist, or it moved.</p>
        <p className="mt-1">
          <Link href={projectsPath()} className="text-sm underline underline-offset-2">
            Go to Stagekeeper
          </Link>
        </p>
      </main>
    </>
  );
}
