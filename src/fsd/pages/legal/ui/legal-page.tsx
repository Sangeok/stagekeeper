import type { ReactElement } from "react";

import { projectsPath } from "@/fsd/shared/routes/projects";
import { ButtonLink } from "@/fsd/shared/ui/button";
import { SiteFooter } from "@/fsd/widgets/site-footer";
import { SiteHeader } from "@/fsd/widgets/site-header";

import { LEGAL_PAGES, effectiveDate, type LegalId, type LegalSection } from "../model/legal-pages";
import { privacySections } from "../model/privacy-sections";
import { termsSections } from "../model/terms-sections";

type Props = { checkoutOpenedOn: string | null };
const SECTIONS: Record<LegalId, (checkoutOpen: boolean) => LegalSection[]> = { privacy: privacySections, terms: termsSections };

function LegalPage({ id, checkoutOpenedOn }: Props & { id: LegalId }): ReactElement {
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
            <p className="mt-3 text-sm text-quiet">Effective {effectiveDate(id, checkoutOpenedOn)}</p>
          </header>
          <div className="mt-9 space-y-10 text-lead leading-7">
            {SECTIONS[id](checkoutOpenedOn !== null).map((section) => (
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

export function PrivacyPage({ checkoutOpenedOn }: Props): ReactElement {
  return <LegalPage id="privacy" checkoutOpenedOn={checkoutOpenedOn} />;
}

export function TermsPage({ checkoutOpenedOn }: Props): ReactElement {
  return <LegalPage id="terms" checkoutOpenedOn={checkoutOpenedOn} />;
}
