"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionResult } from "@/fsd/shared/api/result";
import { agoLabel } from "@/fsd/shared/lib/relative-time";
import { Button } from "@/fsd/shared/ui/button";
import { ConfirmPanel } from "@/fsd/shared/ui/confirm-panel";
import { refStep } from "@harness/app-core/pipeline/pipeline.mjs";
import { PipelineCatalog } from "./pipeline-catalog";
import { catalogEntries, summaryEntries, type PipelineCatalogSummary } from "../model/pipeline-catalog";
import { usePipelineNavigation } from "../model/use-pipeline-navigation";
import { PipelineRail, type SavePipelineAction } from "./pipeline-rail";
import { PipelineRulesPanel } from "./pipeline-rules-panel";
import { PipelineRunPanel } from "./pipeline-run-panel";
import type { PipelineRunActions } from "../model/run-pipeline-input";
import { ProjectModelDefaults, type ProjectModelSettings, type SaveModels } from "./pipeline-model-settings";
import type { LinkedRecipe, PipelineSnapshot } from "../model/rail-state";

export type PipelineSettingsActions = {
  archive: (id: string) => Promise<ActionResult<null>>;
  rename: (id: string, name: string) => Promise<ActionResult<null>>;
  setDefault: (id: string) => Promise<ActionResult<null>>;
  setRule: (type: string, id: string | null) => Promise<ActionResult<null>>;
};
type PipelineSource =
  | { pipelines: PipelineSnapshot[]; catalog?: never; loadEditor?: never }
  | { pipelines?: never; catalog: PipelineCatalogSummary[]; loadEditor: () => Promise<PipelineSnapshot[]> };
type Props = PipelineSource & {
  projectId: string; linkedRecipes?: LinkedRecipe[]; rules: Record<string, string>;
  now: Date; plan: string; roster: string[]; editable: boolean; unavailableReason?: string;
  save: SavePipelineAction; actions: PipelineSettingsActions; runActions?: PipelineRunActions; canRun?: boolean;
  targetKey?: string; modelSettings?: ProjectModelSettings; saveModels?: SaveModels;
};
type Panel = { kind: "closed" } | { kind: "rules" } | { kind: "run"; pipelineId: string; name: string };

export function PipelineList({ projectId, pipelines: initialPipelines, catalog, loadEditor, linkedRecipes, rules, now, plan, roster, editable, unavailableReason, save, actions, runActions, canRun = editable, targetKey, modelSettings, saveModels }: Props) {
  const router = useRouter();
  const [editor, setEditor] = useState<PipelineSnapshot[] | null>(null);
  const [editorFresh, setEditorFresh] = useState(false);
  const [editorError, setEditorError] = useState(false);
  const [editorRequest, reloadEditor] = useState(0);
  const pipelines = useMemo(() => initialPipelines ?? editor ?? [], [initialPipelines, editor]);
  const choices = catalog ?? pipelines;
  const defaultPipeline = choices.find(pipeline => pipeline.isDefault)!;
  const ruleCount = Object.keys(rules).length;
  const [panel, setPanel] = useState<Panel>({ kind: "closed" });
  const [query, setQuery] = useState("");
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [archiving, setArchiving] = useState(false);
  const archiveTrigger = useRef<HTMLButtonElement>(null);
  const [dirty, setDirty] = useState(false), [railBusy, setRailBusy] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null), [unknown, setUnknown] = useState(false);
  const working = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const busy = pending || railBusy;
  const heading = useRef<HTMLHeadingElement>(null);
  const unsaved = dirty || draftName.length > 0 || (rename !== null && rename.name !== pipelines.find(pipeline => pipeline.id === rename.id)?.name);
  const navigation = usePipelineNavigation({
    unsaved: unsaved || busy,
    canLeave: () => !busy && !working.current && (!unsaved || window.confirm("Discard unsaved changes and leave this pipeline?")),
    onLeave: () => { setDirty(false); setDraftName(""); setRename(null); setArchiving(false); setError(null); },
  });
  const { view } = navigation;
  const selected = view.kind === "pipeline" ? view.id : null;
  const current = pipelines.find(pipeline => pipeline.id === selected);
  const isEditing = view.kind !== "catalog";
  useEffect(() => {
    if (!isEditing || !loadEditor) return;
    let cancelled = false;
    void loadEditor().then(rows => {
      if (!cancelled) { setEditor(rows); setEditorFresh(true); setEditorError(false); }
    }, () => { if (!cancelled) setEditorError(true); });
    return () => { cancelled = true; setEditorFresh(false); };
  }, [isEditing, loadEditor, editorRequest]);
  const entries = useMemo(() => catalog ? summaryEntries(catalog) : catalogEntries(pipelines), [catalog, pipelines]);
  const linked = !!current && linkedRecipes?.some(recipe => recipe.pipelineId === current.id);
  const users = current ? pipelines.filter(pipeline => pipeline.definition.steps.includes(refStep(current.id))) : [];
  if (waitingFor !== null && pipelines.some(pipeline => pipeline.id === waitingFor)) setWaitingFor(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [view]);
  const select = (id: string | null): boolean => navigation.navigate(id === null ? { kind: "new" } : { kind: "pipeline", id });
  const mutate = (action: () => Promise<ActionResult<null>>, after?: () => void): void => {
    if (!editable || busy || working.current || unknown) return;
    working.current = true; setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (!alive.current) return;
        if (!result.success) { setError(result.error); return; }
        after?.(); reloadEditor(value => value + 1); router.refresh();
      } catch {
        if (!alive.current) return;
        setUnknown(true); setError("The setting may have changed. Refresh to check before trying again.");
      } finally { working.current = false; }
    });
  };
  return <div className="flex min-w-0 flex-col gap-6">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge pb-4">
      <p className="text-sm text-quiet">Default selection: <span className="font-medium text-ink">{defaultPipeline.name}</span> · {ruleCount ? `${ruleCount} type override${ruleCount === 1 ? "" : "s"}` : "All types"}</p>
      <Button size="sm" variant="quiet" disabled={busy} onClick={() => setPanel({ kind: "rules" })}>Run rules</Button>
    </div>
    {modelSettings && saveModels && <ProjectModelDefaults key={modelSettings.revision} settings={modelSettings} save={saveModels} editable={canRun && !busy} />}
    {targetKey ? <p className="text-sm">Choose a pipeline to run on <strong>{targetKey}</strong>.</p> : null}
    {view.kind === "catalog" ? <section className="flex min-w-0 flex-col gap-4" aria-label="Pipelines">
      <div className="flex items-center justify-between gap-3"><h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">All pipelines</h2>
        {editable ? <Button size="sm" disabled={busy || unknown} onClick={() => select(null)}>New pipeline</Button> : null}</div>
      <p className="text-sm text-quiet">Browse your pipelines and open one to edit, run, or reuse it.</p>
      <PipelineCatalog entries={entries} query={query} onQueryChange={setQuery} disabled={busy} onSelect={select} />
    </section> : <section className="flex min-w-0 flex-col gap-4" aria-label="Pipeline editor">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button size="sm" variant="quiet" disabled={busy} onClick={() => navigation.navigate({ kind: "catalog" })}>← All pipelines</Button>
        {editable ? <Button size="sm" variant="quiet" disabled={busy || unknown || view.kind === "new"} onClick={() => select(null)}>New pipeline</Button> : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={heading} tabIndex={-1} className="min-w-0 break-words text-title font-semibold outline-none">{view.kind === "new" ? "New pipeline" : current?.name ?? choices.find(pipeline => pipeline.id === selected)?.name ?? "Pipeline unavailable"}</h2>
        {current ? <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="mine" disabled={!canRun || !runActions || dirty || busy || unknown}
          onClick={() => setPanel({ kind: "run", pipelineId: current.id, name: current.name })}>Run</Button>
          {editable ? <>
            <Button size="sm" disabled={busy || unknown} onClick={() => { setArchiving(false); setError(null); setRename({ id: current.id, name: current.name }); }}>Rename</Button>
            {current.isDefault ? null : <Button ref={archiveTrigger} size="sm" aria-expanded={archiving} className="aria-expanded:bg-field" disabled={busy || unknown}
              onClick={() => { setError(null); setArchiving(!archiving); }}>Archive</Button>}
          </> : null}</div> : null}
      </div>
      {archiving && current && editable ? <ConfirmPanel label={`Archive ${current.name}`} title={<>Archive {current.name}?</>} action="Archive pipeline" busyAction="Archiving…"
        busy={busy} error={error} onCancel={() => { setError(null); setArchiving(false); archiveTrigger.current?.focus(); }}
        onConfirm={() => mutate(() => actions.archive(current.id), () => {
          setDirty(false); setRename(null); setArchiving(false); toast.success(`Archived · ${current.name}`); navigation.replace({ kind: "catalog" });
        })}>
        <p>It leaves the list and no new item can run on it. Runs already started finish on their own version.</p>
        {unsaved ? <p>Unsaved changes are discarded.</p> : null}
      </ConfirmPanel> : null}
      {dirty && current ? <p className="text-xs text-quiet">Save your changes before starting a run.</p> : null}
      {view.kind === "new" ? <input aria-label="New pipeline name" placeholder="Pipeline name" maxLength={40} disabled={!editable || busy} className="max-w-sm rounded border border-edge bg-paper px-3 py-2 text-sm" value={draftName} onChange={event => setDraftName(event.target.value)} /> : null}
      {rename && editable ? <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); mutate(() => actions.rename(rename.id, rename.name), () => setRename(null)); }}>
        <input aria-label="Pipeline name" className="min-w-0 rounded border border-edge bg-paper px-2 py-1 text-sm" value={rename.name} maxLength={40} disabled={busy || unknown} onChange={event => setRename({ ...rename, name: event.target.value })} />
        <Button size="sm" variant="mine" disabled={busy || unknown} type="submit">Save name</Button><Button size="sm" disabled={busy} onClick={() => setRename(null)}>Cancel</Button>
      </form> : null}
      {(current || view.kind === "new") && (!loadEditor || editor) ? <>
        <p className="text-xs text-quiet">{view.kind === "new" ? "Not saved yet" : current?.saved ? `Version ${current.saved.version} · saved ${agoLabel(current.saved.createdAt, now)} · changes apply to future runs.` : "Initial configuration · changes apply to future runs."}</p>
        {users.length ? <p className="text-xs text-quiet">Used in: {users.map((pipeline, index) => <span key={pipeline.id}>{index ? ", " : ""}<button type="button" className="font-medium text-ink disabled:opacity-50" disabled={busy} onClick={() => select(pipeline.id)}>{pipeline.name}</button></span>)}</p> : null}
        <PipelineRail key={`${projectId}:${selected ?? "new"}`} pipelineId={selected} name={draftName}
          definition={current?.definition ?? { steps: [], gates: [] }} expectedVersion={current?.saved?.version ?? 0}
          pipelines={pipelines} linkedRecipes={linkedRecipes} rules={rules} plan={plan} roster={roster} modelSettings={modelSettings} editable={editable && !linked && !pending && !unknown}
          unavailableReason={linked ? "This shared link is read-only. Copy the published recipe to edit its steps." : unavailableReason} save={save} onSelect={select} onDirtyChange={setDirty} onBusyChange={setRailBusy}
          onSaved={id => { setDirty(false); setDraftName(""); if (view.kind === "new") { setWaitingFor(id); navigation.replace({ kind: "pipeline", id }); } reloadEditor(value => value + 1); router.refresh(); }} />
      </> : <p className="text-sm text-quiet">{editorError ? "Cannot load the editor. Refresh and try again." : (loadEditor && !editorFresh) || waitingFor === selected ? "Loading saved pipeline…" : "This pipeline is no longer available. Choose another pipeline or return to the list."}</p>}
    </section>}
    {error && !archiving ? <p role="alert" className="text-xs text-risk">{error}</p> : null}
    {unknown ? <Button size="sm" onClick={() => window.location.reload()}>Refresh</Button> : null}
    {panel.kind === "rules" ? <PipelineRulesPanel pipelines={choices} rules={rules} editable={editable && !unknown} busy={busy}
      error={error} unavailableReason={unavailableReason} actions={actions} change={mutate} onClose={() => setPanel({ kind: "closed" })} /> : null}
    {panel.kind === "run" && runActions ? <PipelineRunPanel key={panel.pipelineId} pipelineId={panel.pipelineId} name={panel.name} actions={runActions} targetKey={targetKey} onClose={() => setPanel({ kind: "closed" })} /> : null}
  </div>;
}
