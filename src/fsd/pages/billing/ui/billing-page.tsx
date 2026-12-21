import type { ReactElement } from "react";
import { PLANS } from "@harness/shared/plans/limits.mjs";
import type { Plan } from "@harness/shared/plans/limits.mjs";
import { monthlyPriceText, planLabel, planMatrix, yearlyPriceText } from "@/fsd/entities/account-plan";
import { cn } from "@/fsd/shared/lib/class-name";
import { SUPPORT_EMAIL } from "@/fsd/shared/config/operator";
import { longDate } from "@/fsd/shared/lib/long-date";
import { Button } from "@/fsd/shared/ui/button";
import {
  BILLING_NOTE, CHECKOUT_NOTE, CONFIRMING_NOTICE, MANAGE_LABEL, MANAGE_NOTE, MANUAL_PLAN_NOTE, UNAVAILABLE_NOTICE,
  endsLine, paymentFailedLine, renewsLine,
} from "../model/billing-note";

type UsageView = { kind: "limited"; percent: number; resetAt: string | null } | { kind: "unlimited" } | { kind: "unavailable" };

type PaidPlan = "pro" | "max";
type BillingView =
  | { kind: "closed" }
  | { kind: "available" }
  | { kind: "manual" }
  | { kind: "subscribed"; plan: PaidPlan; state: "renews" | "ends" | "past_due"; date: string | null };
type BillingActions = { getPro: () => Promise<void>; getMax: () => Promise<void>; manageSubscription: () => Promise<void> };
type Props = { plan: Plan; usage: UsageView; billing: BillingView; notice: "confirming" | "unavailable" | null; actions: BillingActions; restricted?: boolean };

const PAID_PLANS: readonly PaidPlan[] = ["pro", "max"];

function subscriptionLine(billing: Extract<BillingView, { kind: "subscribed" }>): { text: string; risk: boolean } | null {
  if (billing.state === "past_due") return { text: paymentFailedLine(planLabel(billing.plan)), risk: true };
  if (!billing.date) return null;
  const date = longDate(billing.date);
  return { text: billing.state === "ends" ? endsLine(date, planLabel(billing.plan)) : renewsLine(date), risk: false };
}

function SubscriptionSection({ billing, actions }: Pick<Props, "billing" | "actions">): ReactElement | null {
  if (billing.kind === "closed") return <p className="text-sm text-quiet">{BILLING_NOTE}</p>;
  if (billing.kind === "manual") return <p className="text-sm text-quiet">{MANUAL_PLAN_NOTE}</p>;
  if (billing.kind === "subscribed") {
    const line = subscriptionLine(billing);
    return (
      <section aria-labelledby="subscription-heading" className="flex flex-col items-start gap-2">
        <h2 id="subscription-heading" className="font-medium">Subscription</h2>
        {line ? <p className={cn("text-sm", line.risk ? "text-risk" : "text-quiet")}>{line.text}</p> : null}
        <p className="text-sm text-quiet">{MANAGE_NOTE}</p>
        <form action={actions.manageSubscription}>
          <Button type="submit">{MANAGE_LABEL}</Button>
        </form>
      </section>
    );
  }
  return (
    <section aria-labelledby="subscription-heading" className="flex flex-col gap-3">
      <h2 id="subscription-heading" className="font-medium">Paid plans</h2>
      <ul className="flex flex-col divide-y divide-rule border-y border-rule">
        {PAID_PLANS.map((paid) => (
          <li key={paid} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <p className="text-sm">
              <span className="font-medium">{planLabel(paid)}</span>
              <span className="ml-2 text-quiet">{monthlyPriceText(paid)} {yearlyPriceText(paid)}</span>
            </p>
            <form action={paid === "pro" ? actions.getPro : actions.getMax}>
              <Button type="submit" variant={paid === "pro" ? "mine" : "quiet"}>Get {planLabel(paid)}</Button>
            </form>
          </li>
        ))}
      </ul>
      <p className="text-sm text-quiet">{CHECKOUT_NOTE}</p>
    </section>
  );
}

export function BillingPage({ plan, usage, billing, notice, actions, restricted = false }: Props): ReactElement {
  if (restricted) {
    return (
      <main className="mx-auto flex w-full max-w-app flex-col gap-8 px-5 pt-9 pb-14">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading">Plan</h1>
          <p className="text-sm text-quiet">You are on <span className="font-medium text-ink">{planLabel(plan)}</span>.</p>
          <p className="text-sm text-quiet">You can’t start a new subscription while your account is restricted.</p>
          {notice === "unavailable" ? <p role="status" className="text-sm text-risk">{UNAVAILABLE_NOTICE}</p> : null}
        </div>
        {billing.kind === "subscribed" ? <SubscriptionSection billing={billing} actions={actions} /> : null}
        <p className="text-sm text-quiet">For help with an existing subscription, contact {SUPPORT_EMAIL}.</p>
      </main>
    );
  }
  const rows = planMatrix();
  return (
    <main className="mx-auto flex w-full max-w-app flex-col gap-8 px-5 pt-9 pb-14">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading">Plan</h1>
        <p className="text-sm text-quiet">
          You are on <span className="font-medium text-ink">{planLabel(plan)}</span>.
        </p>
        {notice ? (
          <p role="status" className={cn("text-sm", notice === "unavailable" ? "text-risk" : "text-quiet")}>
            {notice === "unavailable" ? UNAVAILABLE_NOTICE : CONFIRMING_NOTICE}
          </p>
        ) : null}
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

      <SubscriptionSection billing={billing} actions={actions} />
    </main>
  );
}
