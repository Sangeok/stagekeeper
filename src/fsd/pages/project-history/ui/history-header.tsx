import Link from "next/link";
import type { ReactElement } from "react";
import { cn } from "@/fsd/shared/lib/class-name";
import { historyHref, modelHistoryHref } from "../model/history-navigation";

type HistoryMode = "items" | "events" | "models";

const RECORDS_LINE = "Recorded events and reports for the items in this project, newest first.";
const DESCRIPTION: Record<HistoryMode, string> = {
  items: RECORDS_LINE,
  events: RECORDS_LINE,
  models: "Model runs recorded for this project's pipeline steps, newest first.",
};

export function HistoryHeader({ slug, mode }: { slug: string; mode: HistoryMode }): ReactElement {
  const tabs: readonly (readonly [HistoryMode, string, string])[] = [
    ["items", "Items", historyHref(slug, { mode: "items" })],
    ["events", "Events", historyHref(slug, { mode: "events" })],
    ["models", "Models", modelHistoryHref(slug)],
  ];
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-3">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading">History</h1>
        <p className="text-sm text-quiet">{DESCRIPTION[mode]}</p>
      </div>
      <nav aria-label="History view" className="flex gap-4 text-sm">
        {tabs.map(([id, label, href]) => (
          <Link key={id} href={href} aria-current={mode === id ? "page" : undefined}
            className={cn("border-b-2 border-transparent pb-1 text-quiet hover:text-ink", mode === id && "border-ink font-medium text-ink")}>
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
