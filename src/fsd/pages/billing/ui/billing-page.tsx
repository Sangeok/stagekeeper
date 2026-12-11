import type { ReactElement } from "react";
import { PLANS } from "@harness/shared/plans/limits.mjs";
import type { Plan } from "@harness/shared/plans/limits.mjs";
import { planLabel, planMatrix } from "@/fsd/entities/account-plan";
import { cn } from "@/fsd/shared/lib/class-name";
import { BILLING_NOTE } from "../model/billing-note";

type UsageView = { kind: "limited"; percent: number; resetAt: string | null } | { kind: "unlimited" } | { kind: "unavailable" };

export function BillingPage({ plan, usage }: { plan: Plan; usage: UsageView }): ReactElement {
  const rows = planMatrix();
  return (
    <main className="mx-auto flex w-full max-w-app flex-col gap-8 px-5 pt-9 pb-14">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading">Plan</h1>
        <p className="text-sm text-quiet">
          You are on <span className="font-medium text-ink">{planLabel(plan)}</span>.
        </p>
      </div>

      <section aria-labelledby="account-usage-heading" className="flex flex-col gap-3 border-y border-rule py-5">
        <h2 id="account-usage-heading" className="font-medium">Account usage</h2>
        {usage.kind === "limited" ? <>
          <p className="text-heading">{usage.percent}% used</p>
          <div role="progressbar" aria-label="Account usage" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usage.percent} className="h-2 w-full overflow-hidden rounded-full bg-rule">
            <div className="h-full rounded-full bg-ink" style={{ width: `${usage.percent}%` }} />
          </div>
          {usage.percent === 100 && usage.resetAt ? <p className="text-sm text-quiet">
            New runs available at <time dateTime={usage.resetAt}>{usage.resetAt.slice(0, 16).replace("T", " ")} UTC</time>.
          </p> : null}
        </> : <p className="text-heading font-medium">{usage.kind === "unlimited" ? "Unlimited" : "Usage unavailable. Refresh to try again."}</p>}
        <p className="text-sm text-quiet">Shared across your projects and devices. A 5-hour window starts with the first new run. Usage is shown as of this page load.</p>
      </section>

      <section className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-rule text-left">
              <th scope="col" className="px-3 py-2 font-medium text-quiet">
                Limit
              </th>
              {PLANS.map((p) => (
                <th key={p} scope="col" className={cn("px-3 py-2 font-medium", p === plan && "bg-field")}>
                  {planLabel(p)}
                  {p === plan ? <span className="ml-1.5 text-xs font-normal text-quiet">(current)</span> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-rule last:border-b-0">
                <th scope="row" className="px-3 py-2 text-left font-normal text-quiet">
                  {row.label}
                </th>
                {PLANS.map((p) => (
                  <td key={p} className={cn("px-3 py-2", p === plan && "bg-field font-medium")}>
                    {row.values[p]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="text-sm text-quiet">{BILLING_NOTE}</p>
    </main>
  );
}
