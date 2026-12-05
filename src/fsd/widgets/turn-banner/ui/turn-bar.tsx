"use client";

import { cn } from "@/fsd/shared/lib/class-name";
import type { RunnerFacts } from "../model/runner";
import { turnView, type Turn, type TurnView } from "../model/turn";
import { useRunnerNow } from "./runner-line";

const COLOR: Record<TurnView, string> = {
  mine: "bg-mine",
  theirs: "bg-ink",
  idle: "bg-rule",
  none: "bg-rule",
  setup: "bg-rule",
};

export function TurnBar({ turn, runner }: { turn: Turn; runner?: RunnerFacts }) {
  const now = useRunnerNow(runner?.renderedAt);
  return <div aria-hidden="true" className={cn("fixed inset-x-0 top-0 z-50 h-0.5", COLOR[turnView(turn, runner, now)])} />;
}
