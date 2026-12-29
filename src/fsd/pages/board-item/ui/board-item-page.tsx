import type { SelectionDecision } from "@harness/app-core/pipeline/work-selection.mjs";
import { blobHref, DOC_LINK_NOTE, itemStateLabel, NotVerifiedChip, type RepoRef } from "@/fsd/entities/board-item";
import { itemRailSteps, type RailGraph } from "@/fsd/entities/pipeline";
import { ChangePipelineControl, type ChangePipelineAction } from "@/fsd/features/change-item-pipeline";
import { AcceptanceFailure, ItemOwnerActions, ReopenActions, type DiscardAction, type RetryAcceptanceAction, type TransitionAction } from "@/fsd/features/review-gate";
import { HistoryList, toHistoryRows, HISTORY_TRUNCATED_NOTE, type HistoryEventInput, type HistoryReportInput } from "@/fsd/widgets/history-feed";
import { ItemNextStep, itemNextStep, itemProgressLine, type RuntimeClient, type TurnItem } from "@/fsd/widgets/turn-banner";
import { utcMinute } from "@/fsd/shared/lib/relative-time";
import { projectPath } from "@/fsd/shared/routes/project";
import { ButtonLink } from "@/fsd/shared/ui/button";
import { SectionLabel } from "@/fsd/shared/ui/section-label";
import { StepRail } from "@/fsd/shared/ui/step-rail";

export type ItemDoc = { id: string; label: string; path: string; href: string };

type RunState = "running" | "completed" | "closed";

export type BoardItemView = {
  id: string;
  pipeline: { pipelineId: string | null; name: string; canChange: boolean; runState: RunState | null; version: number | null; graph: RailGraph | null; cursor: string | null };
  turn: TurnItem;
  origin: "assign-work" | "owner" | null;
  client: RuntimeClient;
  now: string;
  key: string;
  title: string;
  area: string;
  agent: string;
  status: string;
  reason: string;
  selectionDecision?: SelectionDecision | null;
  results: string[];
  validation: string | null;
  proposedOn: Date;
  acceptedAt: Date | null;
  acceptanceFailure: { id: string; checks: number[]; note: string; path: string | null; commit: string | null; at: Date } | null;
  updatedAt: string;
  docs: ItemDoc[];
  events: HistoryEventInput[];
  reports: HistoryReportInput[];
  repo: RepoRef;
  historyTruncated?: boolean;
};

const RUN_LABEL: Record<RunState, string> = { running: "Run in progress", completed: "Run completed", closed: "Run closed" };
const ORIGIN_LABEL = { "assign-work": "Added by Assign work", owner: "Put on the board by you" } as const;

function railTitle({ pipeline, origin }: BoardItemView): string {
  return [pipeline.name, pipeline.version === null ? null : `version ${pipeline.version}`,
    pipeline.runState === null ? null : RUN_LABEL[pipeline.runState], origin === null ? null : ORIGIN_LABEL[origin]]
    .filter((part): part is string => part !== null).join(" · ");
}

function railSteps({ pipeline, status }: BoardItemView) {
  if (pipeline.graph === null || pipeline.runState === null) return [];
  return itemRailSteps(pipeline.graph, pipeline.cursor, pipeline.runState === "running" && status === "on_hold" ? "held" : pipeline.runState);
}

export function BoardItemPage({ slug, item, transition, discard, retryAcceptance, canWrite, pipelineChoices, changePipeline }: { slug: string; item: BoardItemView; transition: TransitionAction; discard: DiscardAction; retryAcceptance: RetryAcceptanceAction; canWrite: boolean; pipelineChoices: { id: string; name: string }[]; changePipeline: ChangePipelineAction }) {
  const progress = itemProgressLine(item.turn, item.acceptedAt === null ? null : item.acceptedAt.toISOString(), Date.parse(item.now));
  const steps = railSteps(item);
  const next = canWrite ? itemNextStep(item.turn) : null;
  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="font-mono text-xs text-quiet">
          {item.key} · {item.agent} · {item.area}
        </p>
        <h1 className="text-heading">{item.title}</h1>
        <p className="text-sm">
          <span className="font-medium">{itemStateLabel(item.status, item.acceptedAt !== null)}</span>
          {progress === null ? null : <> · <span className={progress.risk ? "text-risk" : undefined}>{progress.text}</span></>}
        </p>
        <p className="font-mono text-xs text-quiet">
          Proposed {utcMinute(item.proposedOn)}{item.acceptedAt !== null ? ` · Accepted ${utcMinute(item.acceptedAt)}` : null}
        </p>
      </header>

      <section aria-label="Progress" className="flex flex-col gap-3">
        <p className="text-xs text-quiet">{railTitle(item)}</p>
        {steps.length > 0 ? <StepRail steps={steps} label="Progress steps" size="sm" /> : null}
      </section>

      {next !== null ? <ItemNextStep step={next} defaultClient={item.client} /> : null}

      <AcceptanceFailure
        key={JSON.stringify([slug, item.key])}
        itemKey={item.key}
        updatedAt={item.updatedAt}
        canWrite={canWrite}
        retryAcceptance={retryAcceptance}
        failure={item.acceptanceFailure === null ? null : {
          ...item.acceptanceFailure, at: utcMinute(item.acceptanceFailure.at),
          href: item.acceptanceFailure.path !== null && item.acceptanceFailure.commit !== null
            ? blobHref(item.repo, item.acceptanceFailure.path, item.acceptanceFailure.commit) : null,
        }}
      />

      <dl className="flex flex-col gap-4 text-sm">
        <div>
          <dt className="mb-1 text-caption uppercase text-quiet">Evidence</dt>
          <dd className="whitespace-pre-wrap">{item.reason}</dd>
        </div>
        <div>
          <dt className="mb-1 text-caption uppercase text-quiet">Result</dt>
          <dd>
            {item.results.length === 0 ? (
              <span className="text-quiet">None yet</span>
            ) : (
              <ol className="list-decimal space-y-1 pl-5">
                {item.results.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ol>
            )}
          </dd>
        </div>
        <div>
          <dt className="mb-1 text-caption uppercase text-quiet">Validation</dt>
          <dd>
            {item.validation ?? <NotVerifiedChip />}
          </dd>
        </div>
      </dl>
      {item.selectionDecision ? <section aria-label="Assignment decision" className="flex flex-col gap-3 text-sm">
        <SectionLabel>Assignment decision</SectionLabel>
        <dl className="space-y-3">
          <div><dt className="font-medium">Selection policy</dt><dd className="whitespace-pre-wrap">{item.selectionDecision.policy}</dd></div>
          <div><dt className="font-medium">Why this work</dt><dd className="whitespace-pre-wrap">{item.selectionDecision.criterion}</dd></div>
          <div><dt className="font-medium">Readiness</dt><dd className="whitespace-pre-wrap">{item.selectionDecision.readiness}</dd></div>
          <div><dt className="font-medium">Why {item.agent}</dt><dd className="whitespace-pre-wrap">{item.selectionDecision.assignmentReason}</dd></div>
        </dl>
        <ul className="space-y-2">{item.selectionDecision.evidence.map((evidence, index) => <li key={index}><span className="font-mono text-xs">{evidence.key}</span><blockquote className="border-l border-edge pl-3 whitespace-pre-wrap">{evidence.quote}</blockquote></li>)}</ul>
        {item.selectionDecision.comparisons.length ? <div><p className="font-medium">Other candidates</p><ul className="space-y-2">{item.selectionDecision.comparisons.map(comparison => <li key={comparison.key}><span className="font-mono text-xs">{comparison.key}</span> · {comparison.reason}</li>)}</ul></div> : <p className="text-quiet">No other eligible candidates at the time of assignment.</p>}
      </section> : null}

      {item.docs.length > 0 ? (
        <section>
          <SectionLabel>Documents</SectionLabel>
          <ul className="flex flex-col gap-1 text-sm">
            {item.docs.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-baseline gap-2">
                <a href={doc.href} target="_blank" rel="noreferrer">
                  {doc.label} ↗
                </a>
                <span className="font-mono text-xs text-quiet">{doc.path}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-quiet">{DOC_LINK_NOTE}</p>
        </section>
      ) : null}

      {canWrite ? (
        <section aria-label="Other actions" className="flex flex-col gap-6 border-t border-rule pt-6">
          <SectionLabel>Other actions</SectionLabel>
          <ReopenActions itemKey={item.key} status={item.status} updatedAt={item.updatedAt} transition={transition} />
          <ItemOwnerActions itemKey={item.key} status={item.status} updatedAt={item.updatedAt} transition={transition} discard={discard} />
          {item.pipeline.canChange && pipelineChoices.length > 0 ? <ChangePipelineControl
            key={JSON.stringify([item.id, item.pipeline.pipelineId, item.updatedAt])} itemKey={item.key} updatedAt={item.updatedAt}
            pipelines={pipelineChoices} change={changePipeline} /> : null}
          <ButtonLink size="sm" className="self-start" href={`${projectPath(slug, "/pipeline")}?work=${encodeURIComponent(item.key)}`} data-usage-action="open_pipeline">{`Run another pipeline on ${item.key}`}</ButtonLink>
        </section>
      ) : null}

      <section>
        <SectionLabel>History</SectionLabel>
        <HistoryList rows={toHistoryRows(item.events, item.reports, { repo: item.repo, order: "asc" })} showReportNote={false} />
        {item.historyTruncated ? (
          <p className="mt-2 text-xs text-quiet">{HISTORY_TRUNCATED_NOTE}</p>
        ) : null}
      </section>
    </>
  );
}
