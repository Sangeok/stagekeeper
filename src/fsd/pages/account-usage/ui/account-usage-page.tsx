import type { Plan } from "@harness/shared/plans/limits.mjs";
import { planLabel } from "@/fsd/entities/account-plan";
import { ResetUsage, type PassGroup, type ResetAction } from "@/fsd/features/reset-usage";
import { utcMinute } from "@/fsd/shared/lib/relative-time";

type UsageView =
  | { kind: "limited"; percent: number; resetAt: string | null }
  | { kind: "unlimited" }
  | { kind: "unavailable" };

type Props = { plan: Plan; usage: UsageView; passes: PassGroup[]; resetVersion: number; reset: ResetAction };

export function AccountUsagePage({ plan, usage, passes, resetVersion, reset }: Props) {
  return (
    <main className="mx-auto flex w-full max-w-app flex-col gap-8 px-5 pt-9 pb-14">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading">Usage</h1>
        <p className="text-quiet">
          Your <span className="font-medium text-ink">{planLabel(plan)}</span> plan covers all your projects and devices.
        </p>
      </div>

      <section aria-labelledby="account-usage-heading" className="flex flex-col gap-3 border-y border-rule py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="account-usage-heading" className="font-medium">New agent runs</h2>
          {usage.kind === "limited" && <p className="text-title font-medium tabular-nums">{usage.percent}% used</p>}
          {usage.kind === "unlimited" && <p className="text-title font-medium">Unlimited</p>}
        </div>
        {usage.kind === "limited" && (
          <>
            <div
              role="progressbar"
              aria-label="Account usage"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={usage.percent}
              className="h-2 w-full overflow-hidden rounded-full bg-rule"
            >
              <div className="h-full rounded-full bg-ink" style={{ width: `${usage.percent}%` }} />
            </div>
            <p className="text-quiet">
              {usage.resetAt ? (
                <>
                  {usage.percent === 100 ? "New runs available at" : "Resets at"}{" "}
                  <time dateTime={usage.resetAt} className="whitespace-nowrap font-mono text-xs text-ink">
                    {utcMinute(new Date(usage.resetAt))} UTC
                  </time>.
                </>
              ) : "Your next new run starts a 5-hour window."}
            </p>
          </>
        )}
        {usage.kind === "unavailable" && <p className="text-quiet">Usage unavailable. Refresh to try again.</p>}
      </section>

      {usage.kind !== "unavailable" && (
        <ResetUsage
          plan={plan}
          percent={usage.kind === "limited" ? usage.percent : null}
          resetAt={usage.kind === "limited" ? usage.resetAt : null}
          passes={passes}
          resetVersion={resetVersion}
          reset={reset}
        />
      )}

      {usage.kind === "limited" && (
        <div className="flex max-w-[64ch] flex-col gap-2 text-quiet">
          <p>Each new agent run counts toward the same 5-hour limit. You can resume or finish existing runs even after you reach the limit.</p>
          <p className="text-xs">Usage is shown as of when this page opened.</p>
        </div>
      )}
    </main>
  );
}
