import type { ReactElement } from "react";

import { cn } from "@/fsd/shared/lib/class-name";

export type StepRailState = "done" | "current" | "stopped" | "upcoming";

export type StepRailStep = { key: string; label: string; you?: boolean; state?: StepRailState };

export const STEP_RAIL_ROW_MAX = 8;

type Props = { steps: readonly StepRailStep[]; label: string; size?: "lead" | "sm" };

function circleClass(step: StepRailStep): string {
  if (step.state === undefined) return step.you ? "border-mine bg-mine text-on-mine" : "border-edge text-quiet";
  if (step.state === "current") return step.you ? "border-mine bg-mine text-on-mine" : "border-ink bg-ink text-ground";
  return step.state === "stopped" ? "border-edge text-ink" : "border-edge text-quiet";
}

function labelClass(step: StepRailStep): string | false {
  if (step.state === undefined) return step.you === true && "text-mine";
  if (step.state === "current") return cn("font-medium", step.you && "text-mine");
  return step.state !== "stopped" && "text-quiet";
}

export function StepRail({ steps, label, size = "lead" }: Props): ReactElement {
  const row = steps.length <= STEP_RAIL_ROW_MAX;
  return (
    <ol aria-label={label} className={cn("flex flex-col gap-3.5", row && "md:flex-row md:gap-0")}>
      {steps.map((step, index) => {
        const waiting = step.state === undefined || step.state === "current";
        return (
          <li
            key={step.key}
            aria-current={step.state === "current" ? "step" : undefined}
            className={cn(
              "relative flex items-baseline gap-3",
              row && "md:flex-1 md:basis-0 md:flex-col md:items-start md:gap-2 md:pr-3",
              row && "md:before:absolute md:before:top-[13px] md:before:right-0 md:before:left-[26px] md:before:h-px md:before:bg-rule md:before:content-[''] md:last:before:hidden",
            )}
          >
            <span
              aria-hidden="true"
              className={cn("relative z-[1] grid size-[26px] shrink-0 place-items-center rounded-full border-[1.5px] bg-ground font-mono text-xs", circleClass(step))}
            >
              {step.state === "done" ? "✓" : index + 1}
            </span>
            <span className={cn(size === "lead" ? "text-lead font-medium" : "text-sm", row && "md:hyphens-auto", labelClass(step))}>{step.label}</span>
            {step.you ? <span className={cn("ml-auto text-xs font-medium md:ml-0", waiting ? "text-mine" : "text-quiet")}>you</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
