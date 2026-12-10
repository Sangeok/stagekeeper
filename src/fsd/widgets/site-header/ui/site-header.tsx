import Link from "next/link";
import type { ReactElement, ReactNode } from "react";

import { cn } from "@/fsd/shared/lib/class-name";
import { docsPath } from "@/fsd/shared/routes/docs";
import { sitePath } from "@/fsd/shared/routes/site";

const WIDTH = { marketing: "max-w-marketing", docs: "max-w-docs" } as const;

export function SiteHeader({ width, children }: { width: keyof typeof WIDTH; children: ReactNode }): ReactElement {
  return (
    <header className="border-b border-rule">
      <div className={cn("mx-auto flex min-h-16 w-full items-center justify-between gap-4 px-4 py-3 md:px-6", WIDTH[width])}>
        <Link href="/" className="shrink-0 font-semibold">
          Stagekeeper
        </Link>
        <nav aria-label="Main navigation" className="flex items-center gap-3 text-sm sm:gap-5">
          <Link href={docsPath("overview")} className="underline underline-offset-[3px]">Docs</Link>
          <Link href={sitePath("pricing")} className="underline underline-offset-[3px]">Pricing</Link>
          {children}
        </nav>
      </div>
    </header>
  );
}
