import type { ReactElement } from "react";
import { PLANS } from "@harness/shared/plans/limits.mjs";

import { monthlyPriceText, planLabel, planMatrix, yearlyPriceText } from "@/fsd/entities/account-plan";
import { accountPath } from "@/fsd/shared/routes/account";
import { billingPath } from "@/fsd/shared/routes/billing";
import { projectsPath } from "@/fsd/shared/routes/projects";
import { ButtonLink, buttonClass } from "@/fsd/shared/ui/button";
import { SiteFooter } from "@/fsd/widgets/site-footer";
import { SiteHeader } from "@/fsd/widgets/site-header";

import { PLAN_SUMMARIES, PRICE_NOTE, PRICING_INTRO, UNAVAILABLE_LABEL, pricingQuestions } from "../model/pricing-copy";

type Props = { signedIn: boolean; checkoutOpen: boolean; signInAction: () => Promise<void>; restricted?: boolean };

export function PricingPage({ signedIn, checkoutOpen, signInAction, restricted = false }: Props): ReactElement {
  const rows = planMatrix();
  const accountDestination = restricted ? accountPath() : projectsPath();
  const accountLabel = restricted ? "Open account" : "Open projects";
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader width="marketing">
        {signedIn ? (
          <ButtonLink href={accountDestination} prefetch={false} variant="mine" size="sm">{accountLabel}</ButtonLink>
        ) : (
          <form action={signInAction} data-usage-action="sign_in">
            <button type="submit" className="text-sm text-quiet hover:text-ink">Sign in</button>
          </form>
        )}
      </SiteHeader>

      <main className="mx-auto w-full max-w-marketing px-4 pb-16 md:px-6">
        <header className="py-12 md:py-16">
          <h1 className="text-display text-balance">Pricing Pending</h1>
          <p className="mt-5 max-w-[65ch] text-lead leading-7 text-quiet">{PRICING_INTRO}</p>
        </header>

        <section aria-label="Plans" className="grid gap-4 md:grid-cols-3">
          {PLANS.map((plan) => {
            const yearly = yearlyPriceText(plan);
            return (
              <div key={plan} className="flex min-w-0 flex-col gap-3 rounded-lg border border-rule bg-paper p-5">
                <h2 className="text-title font-semibold">{planLabel(plan)}</h2>
                <div>
                  <p className="text-heading">{monthlyPriceText(plan)}</p>
                  <p className="min-h-5 text-sm text-quiet">{yearly}</p>
                </div>
                <p className="flex-1 text-sm text-quiet">{PLAN_SUMMARIES[plan]}</p>
                {plan === "free" ? (
                  signedIn ? (
                    <ButtonLink href={accountDestination} prefetch={false} variant="mine">{accountLabel}</ButtonLink>
                  ) : (
                    <form action={signInAction} data-usage-action="sign_in">
                      <button type="submit" className={buttonClass("mine", "md", "w-full")}>Start free</button>
                    </form>
                  )
                ) : restricted ? null : checkoutOpen ? (
                  <ButtonLink href={billingPath()} prefetch={false}>Get {planLabel(plan)}</ButtonLink>
                ) : (
                  <p className="rounded-md border border-rule px-3 py-[7px] text-center text-sm text-quiet">{UNAVAILABLE_LABEL}</p>
                )}
              </div>
            );
          })}
        </section>
        <p className="mt-3 text-xs text-quiet">{PRICE_NOTE}</p>

        <section aria-labelledby="plan-limits-heading" className="mt-12 border-t border-rule pt-11">
          <h2 id="plan-limits-heading" className="mb-5 text-caption uppercase text-quiet">What each plan includes</h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-rule text-left">
                  <th scope="col" className="py-2 pr-3 font-medium text-quiet">Limit</th>
                  {PLANS.map((plan) => (
                    <th key={plan} scope="col" className="py-2 pr-3 font-medium">{planLabel(plan)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label} className="border-b border-rule last:border-b-0">
                    <th scope="row" className="py-2 pr-3 text-left font-normal text-quiet">{row.label}</th>
                    {PLANS.map((plan) => (
                      <td key={plan} className="py-2 pr-3 align-top">{row.values[plan]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="pricing-questions-heading" className="mt-12 border-t border-rule pt-11">
          <h2 id="pricing-questions-heading" className="mb-5 text-caption uppercase text-quiet">Questions</h2>
          <dl className="grid gap-x-14 gap-y-7 md:grid-cols-2">
            {pricingQuestions(checkoutOpen).map((entry) => (
              <div key={entry.question}>
                <dt className="text-title font-semibold">{entry.question}</dt>
                <dd className="mt-2 max-w-[52ch] text-sm text-quiet">{entry.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
      <SiteFooter width="marketing" />
    </div>
  );
}
