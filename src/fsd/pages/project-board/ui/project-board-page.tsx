import Link from "next/link";

import { OverBudgetChip, itemStateLabel } from "@/fsd/entities/board-item";
import { cn } from "@/fsd/shared/lib/class-name";
import { Chip } from "@/fsd/shared/ui/chip";
import { itemPath } from "@/fsd/shared/routes/project";
import { SectionLabel } from "@/fsd/shared/ui/section-label";
import type { ActivityItem, Briefing, TeamMember } from "../model/briefing";

export function ProjectBoardPage({ slug, briefing }: { slug: string; briefing: Briefing }) {
  const rows = briefing.activity;
  return (
    <>
      <section>
        <SectionLabel>Activity</SectionLabel>
        {rows.length === 0 ? (
          <p className="text-sm text-quiet">No activity yet.</p>
        ) : (
          <div className="rounded-lg border border-rule bg-paper">
            {rows.map((item) => (
              <ActivityRow key={item.key} slug={slug} item={item} />
            ))}
          </div>
        )}
      </section>
      <section>
        <SectionLabel>Team</SectionLabel>
        <TeamRow team={briefing.team} />
      </section>
    </>
  );
}

function ActivityRow({ slug, item }: { slug: string; item: ActivityItem }) {
  const isQuiet = item.tone === "done" || item.tone === "hold" || item.tone === "muted";
  return (
    <Link
      href={itemPath(slug, item.key)}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-rule px-3.5 py-2.5 last:border-b-0 hover:bg-field"
    >
      <span className={cn("text-sm", isQuiet && "text-quiet")}>
        <span className="mr-2.5 font-mono text-xs">{item.key}</span>
        {item.tone === "risk" ? <span className="text-risk">{item.line}</span> : item.line}
        <span className="ml-2 text-xs text-quiet">{item.pipelineName}</span>
      </span>
      <span className="flex items-center gap-1.5">
        {item.overBudget ? <OverBudgetChip /> : null}
        <Chip tone="done">{itemStateLabel(item.status, item.accepted)}</Chip>
      </span>
    </Link>
  );
}

function TeamRow({ team }: { team: TeamMember[] }) {
  return (
    <div className="flex flex-wrap gap-x-[22px] gap-y-1.5 text-xs text-quiet">
      {team.map((member) => (
        <span key={member.agent} className="inline-flex items-baseline gap-1.5">
          <b className="font-mono font-normal text-ink">{member.agent}</b>
          {member.state}
        </span>
      ))}
    </div>
  );
}
