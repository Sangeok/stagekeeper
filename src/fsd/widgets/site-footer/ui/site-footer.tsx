import Link from "next/link";
import type { ReactElement } from "react";

import { supportMailto } from "@/fsd/shared/config/operator";
import { cn } from "@/fsd/shared/lib/class-name";
import { docsPath } from "@/fsd/shared/routes/docs";
import { sitePath } from "@/fsd/shared/routes/site";

const WIDTH = { marketing: "max-w-marketing", docs: "max-w-docs" } as const;

const LINKS: { label: string; href: string }[] = [
  { label: "Docs", href: docsPath("overview") },
  { label: "Pricing", href: sitePath("pricing") },
  { label: "Privacy", href: sitePath("privacy") },
  { label: "Terms", href: sitePath("terms") },
];

export function SiteFooter({ width }: { width: keyof typeof WIDTH }): ReactElement {
  return (
    <footer className="mt-auto border-t border-rule">
      <div className={cn("mx-auto flex w-full flex-wrap items-center justify-between gap-x-5 gap-y-3 px-4 py-5 text-xs text-quiet md:px-6", WIDTH[width])}>
        <Link href="/">Stagekeeper</Link>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="underline underline-offset-4">
              {link.label}
            </Link>
          ))}
          <a href={supportMailto()} className="underline underline-offset-4">
            Contact
          </a>
        </nav>
      </div>
    </footer>
  );
}
