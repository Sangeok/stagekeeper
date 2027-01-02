import Link from "next/link";
import type { ReactNode } from "react";
import { announcementListPath, announcementPath } from "@/fsd/shared/routes/announcements";
import { projectHomePath, projectAnnouncementPath, projectsPath } from "@/fsd/shared/routes/projects";
import { buttonClass } from "@/fsd/shared/ui/button";
import { DecisionForm, DraftForm, ReviewForm } from "./announcement-forms";
import { phaseLabels, type AnnouncementSummary, type AnnouncementView, type FormAction } from "../model/announcement-view";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="grid min-w-0 gap-3 rounded-lg border border-rule bg-paper p-4">
    <h2 className="text-title font-medium">{title}</h2>{children}
  </section>;
}

const layout = "mx-auto grid w-full max-w-app gap-5 px-5 py-8";
export function AnnouncementListPage({ runs, create }: { runs: readonly AnnouncementSummary[]; create: FormAction }) {
  return <main className={layout}>
    <Link className="text-sm text-mine" href={projectsPath()}>Back to projects</Link>
    <div className="grid gap-1"><h1 className="text-heading">Release announcements</h1>
      <p>Turn approved changes into a text file for your audience. No repository is required, and nothing is posted or sent.</p></div>
    <Section title="Saved announcements">
      {runs.length ? <ul className="grid gap-2">{runs.map(run => <li key={run.id}>
        <Link href={announcementPath(run.id)} className="text-mine [overflow-wrap:anywhere]">{run.title ?? `Announcement ${run.id}`}</Link>
        <p className="text-sm text-quiet">{phaseLabels[run.phase]} · Version {run.version}</p>
      </li>)}</ul> : <p className="text-sm text-quiet">No saved announcements yet. Create a draft below.</p>}
    </Section>
    <Section title="Create a draft">
      <p className="text-sm">Stagekeeper saves the inputs, draft revisions, and review notes to your account. The first draft is assembled from the changes you supply. You check their sources and wording before a separate owner decision.</p>
      <DraftForm action={create} />
    </Section>
  </main>;
}

type DetailProps = { run: AnnouncementView } & (
  { projectId: string; exportApproved: boolean } | { revise: FormAction; review: FormAction; decide: FormAction }
);
export function AnnouncementDetailPage(props: DetailProps) {
  const { run } = props;
  const { input } = run;
  const editable = "revise" in props;
  const downloadable = editable ? run.phase === "approved" : props.exportApproved;
  const phaseLabel = !editable && run.phase === "approved" && !downloadable ? "Download unavailable"
    : !editable && run.phase === "approval" && run.review?.choice !== "pass" ? "Review not verified" : phaseLabels[run.phase];
  const url = editable ? announcementPath(run.id) : projectAnnouncementPath(props.projectId, run.id);
  return <main className={layout}>
    <Link href={editable ? announcementListPath : projectHomePath(props.projectId)} className="text-sm text-mine">{editable ? "Back to release announcements" : "Back to project"}</Link>
    <div><h1 className="text-heading">Release announcement</h1><p className="text-quiet">{phaseLabel} · Run version {run.version}</p></div>
    <Section title="Draft">
      <p className="text-sm text-quiet">Draft revision {run.artifactVersion} · {run.draftedBy === "local-composer" ? "Assembled from your inputs" : "Saved by you"}</p>
      <pre className="whitespace-pre-wrap break-words font-sans text-lead">{run.text}</pre>
      <p className="text-xs text-quiet">{editable ? "Saved to your account." : "Saved to this project."} Only the approved draft text is downloaded. This workflow does not publish or send messages.</p>
    </Section>
    <Section title="Inputs for this revision">
      <ol className="list-decimal space-y-3 pl-5">{input.changes.map((change, index) => <li key={index} className="[overflow-wrap:anywhere]">
        <p>{change.statement}</p>
        <p className="text-sm">Source: {change.source}</p><p className="text-sm">Approval evidence: {change.approval}</p>
        <p className="text-sm">Release status: Preview</p>
      </li>)}</ol>
      <dl className="grid gap-1 break-words text-sm"><dt className="font-medium">Intended audience</dt><dd>{input.audience}</dd>
        <dt className="font-medium">Brand revision</dt><dd>{input.brandRevision}</dd>
        <dt className="font-medium">Brand guidance</dt><dd>{input.brandGuidance}</dd></dl>
    </Section>
    <Section title="Review and approval">
      {run.review ? <p className="break-words"><strong>Review: {run.review.choice === "pass" ? "Passed" : "Changes requested"}.</strong> {run.review.note}</p> : null}
      {run.decision ? <p className="break-words"><strong>Owner decision: {run.decision.choice === "approve" ? "Approved for download" : "Sent back to drafting"}.</strong> {run.decision.note}</p> : null}
      {run.phase === "review" && !run.grounded ? <p className="text-sm text-risk">This wording does not match the approved changes. Request changes, or correct the approved change and rebuild from inputs before marking review passed.</p> : null}
      {editable && run.phase === "review" ? <ReviewForm action={props.review} grounded={run.grounded} /> : null}
      {editable && run.phase === "approval" ? <DecisionForm action={props.decide} /> : null}
      {editable && run.phase === "changes" ? <p>Revise the inputs or draft below and submit a new revision for review.</p> : null}
      {downloadable ? <a className={buttonClass("mine", "md", "justify-self-start")} href={`${url}/download?version=${run.version}`} download>Download approved text</a> : null}
    </Section>
    {editable ? <details key={run.version} className="rounded-lg border border-rule bg-paper p-4">
      <summary className="cursor-pointer font-medium">Revise inputs or draft</summary>
      <div className="mt-3"><DraftForm input={input} text={run.text} action={props.revise} /></div>
    </details> : null}
  </main>;
}
