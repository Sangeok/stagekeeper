import type { ReactElement } from "react";

import { projectsPath } from "@/fsd/shared/routes/projects";
import { ButtonLink } from "@/fsd/shared/ui/button";
import { SiteFooter } from "@/fsd/widgets/site-footer";
import { SiteHeader } from "@/fsd/widgets/site-header";

import { EFFECTIVE_DATE, LEGAL_PAGES, type LegalId, type LegalSection } from "../model/legal-pages";
import { PRIVACY_SECTIONS } from "../model/privacy-sections";
import { TERMS_SECTIONS } from "../model/terms-sections";

const SECTIONS: Record<LegalId, LegalSection[]> = { privacy: PRIVACY_SECTIONS, terms: TERMS_SECTIONS };

function LegalPage({ id }: { id: LegalId }): ReactElement {
  const page = LEGAL_PAGES[id];
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader width="marketing">
        <ButtonLink href={projectsPath()} prefetch={false} variant="mine" size="sm">Open Stagekeeper</ButtonLink>
      </SiteHeader>
      <main className="mx-auto w-full max-w-marketing px-4 py-8 md:px-6 lg:py-12">
        <article className="max-w-3xl">
          <header className="border-b border-rule pb-8">
            <h1 className="text-display text-balance">{page.title}</h1>
            <p className="mt-5 max-w-[65ch] text-lead leading-7 text-quiet">{page.description}</p>
            <p className="mt-3 text-sm text-quiet">Effective {EFFECTIVE_DATE}</p>
          </header>
          <div className="mt-9 space-y-10 text-lead leading-7">
            {SECTIONS[id].map((section) => (
              <section key={section.heading}>
                <h2 className="mb-4 text-heading">{section.heading}</h2>
                <div className="space-y-4">
                  {section.blocks.map((block) =>
                    typeof block === "string" ? (
                      <p key={block}>{block}</p>
                    ) : (
                      <ul key={block[0]} className="list-disc space-y-2 pl-5">
                        {block.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    ),
                  )}
                </div>
              </section>
            ))}
          </div>
        </article>
      </main>
      <SiteFooter width="marketing" />
    </div>
  );
}

export function PrivacyPage(): ReactElement {
  return <LegalPage id="privacy" />;
}

export function TermsPage(): ReactElement {
  return <LegalPage id="terms" />;
}
