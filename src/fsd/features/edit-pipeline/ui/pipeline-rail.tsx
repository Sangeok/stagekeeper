"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { DEFAULT_SELECTION_POLICY, STEP_KINDS, REQUIRED_NODES, TAIL_NODES, PROJECT_AGENTS, gateId, refId, expand, sequence, usersOf } from "@harness/app-core/pipeline/pipeline.mjs";
import type { Definition } from "@harness/app-core/pipeline/pipeline.mjs";
import { autoEdgeLabel, gateLabel, gateTooltip, nodeAgentLabel, nodeLabel } from "@/fsd/entities/pipeline";
import { cn } from "@/fsd/shared/lib/class-name";
import { Button } from "@/fsd/shared/ui/button";
import { Chip } from "@/fsd/shared/ui/chip";
import { PIPELINE_EDIT_PLAN_GATE } from "../model/plan-gate";
import { PIPELINE_STALE, PIPELINE_UNKNOWN, type SavePipelineInput, type SavePipelineResult } from "../model/pipeline-save-state";
import { beginPipelineSave, createPipelineDraft, discardPipelineDraft, finishPipelineSave, isPipelineDirty, receivePipelineSnapshot, editPipelineDraft } from "../model/pipeline-draft-state";
import { addNode, addSlot, check, hasUngatedRunnable, referencePickerChoice, isProjectSlot, moveSlot, insertGate, removeGate, removeNode, preview, swapTail, type CompositionContext, type LinkedRecipe, type PipelineSnapshot, type Step } from "../model/rail-state";
import { findInsertionConflicts } from "../model/insertion-conflicts";
import { gateDetails, pickerStepDetails, preferredPickerPurpose } from "../model/picker-catalog";
import { PipelinePicker, type PickerMove } from "./pipeline-picker";

import { WorkflowModels, type ProjectModelSettings, editableModelPolicy } from "./pipeline-model-settings";

export type SavePipelineAction = (input: SavePipelineInput) => Promise<SavePipelineResult>;
type Props = {
  pipelineId: string | null; name?: string; definition: Definition; expectedVersion?: number;
  pipelines: PipelineSnapshot[]; linkedRecipes?: readonly LinkedRecipe[]; rules: Record<string, string>; plan: string; roster: string[];
  modelSettings?: ProjectModelSettings; editable: boolean; save: SavePipelineAction; unavailableReason?: string;
  onSelect?: (id: string) => void; onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void; onSaved?: (id: string) => void;
};
type Move = PickerMove & { resolve: () => Step; reference?: { id: string; name: string } };
type EdgeMenuState = { kind: "closed" } | { kind: "open"; before: string | null; inspectedMoveId?: string };

export function PipelineRail({ pipelineId, name, definition, expectedVersion = 0, pipelines, linkedRecipes = [], rules, plan, roster, editable, save, unavailableReason, onSelect, onDirtyChange, onBusyChange, onSaved, modelSettings }: Props) {
  const initial = (value: Definition): Definition => modelSettings ? { ...value, modelPolicy: editableModelPolicy(pipelineId ?? "draft:new", value) } : value;
  const [editor, setEditor] = useState(() => createPipelineDraft({ definition: initial(definition), version: expectedVersion }));
  const [edgeMenu, setEdgeMenu] = useState<EdgeMenuState>({ kind: "closed" });
  const [expanded, setExpanded] = useState(false);
  const [confirmingNoGate, setConfirmingNoGate] = useState(false);
  const [externalChange, setExternalChange] = useState(false);
  const [pending, startTransition] = useTransition();
  const conflictDescriptionId = useId();
  const pickerTrigger = useRef<HTMLButtonElement>(null);
  const stepElements = useRef(new Map<string, HTMLDivElement>());
  const saving = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const draftDefinition = editor.definition, baseline = editor.baseline;
  const busy = editor.request.status === "saving";
  const recoveryMessage = editor.request.status === "stale" ? PIPELINE_STALE
    : editor.request.status === "unknown" ? PIPELINE_UNKNOWN : null;
  const dirty = isPipelineDirty(editor);
  const fingerprint = JSON.stringify({ pipelines, linkedRecipes, rules });
  const inputKey = JSON.stringify([fingerprint, definition, expectedVersion, plan, editable, roster]);
  const [seen, setSeen] = useState({ fingerprint, inputKey });
  if (seen.inputKey !== inputKey) {
    setSeen({ fingerprint, inputKey });
    setEditor(current => receivePipelineSnapshot(current, { definition: initial(definition), version: expectedVersion }));
    setEdgeMenu({ kind: "closed" });
    setConfirmingNoGate(false);
    if (dirty && seen.fingerprint !== fingerprint) setExternalChange(true);
  }
  const id = pipelineId ?? "draft:new";
  const definitions: Record<string, Definition> = Object.create(null);
  for (const pipeline of pipelines) definitions[pipeline.id] = pipeline.definition;
  const context: CompositionContext = { pipelineId: id, definitions,
    mustRun: pipelines.filter(pipeline => pipeline.isDefault || Object.values(rules).includes(pipeline.id)).map(pipeline => pipeline.id) };
  const draftComposition = preview(draftDefinition, plan, context);
  const validation = check(draftDefinition, plan, context);
  const ungated = hasUngatedRunnable(draftComposition);
  const draftDefinitions = Object.assign(Object.create(null), definitions, { [id]: draftDefinition });
  const expandedDraft = expanded ? expand(id, draftDefinitions) : null;
  const savedDefinitions = Object.assign(Object.create(null), definitions, { [id]: definition });
  const savedGraph = expand(id, savedDefinitions);
  const names = (target: string): string => pipelines.find(pipeline => pipeline.id === target)?.name ?? target;
  const affected = usersOf(id, draftDefinitions);
  const canEdit = editable && !busy && !pending;
  const hasTwoTailSteps = !expanded && draftDefinition.steps.filter(step => TAIL_NODES.includes(step)).length === 2;
  const swapStep = canEdit && hasTwoTailSteps ? swapTail(draftDefinition, plan, context) : null;
  const missing = STEP_KINDS.filter(kind => !isProjectSlot(kind) && !draftDefinition.steps.includes(kind));
  const movesFor = (before: string | null): Move[] => {
    const automaticTarget = context.mustRun.find(target => target === id || affected.includes(target));
    const bindings = new Map(linkedRecipes.map(({ pipelineId, revoked }) => [pipelineId, revoked]));
    const stageMove = (id: string, kind: string, label: string, resolve: () => Step, details = pickerStepDetails(kind)): Move => {
      const step = resolve();
      return {
        id, title: nodeLabel(kind), label, kind: "step", resolve, available: step.ok,
        purposes: details ? [details.purpose] : [], terms: [kind, ...(details?.aliases ?? []), details?.output ?? ""],
        output: details?.output, runHint: details?.runHint, reason: step.ok ? undefined : step.reason,
      };
    };
    return [
      ...(before === null ? [] : [stageMove("gate", "gate", "Add gate", () => insertGate(draftDefinition, gateId(before), plan, context), gateDetails)]),
      ...PROJECT_AGENTS.filter(agent => agent !== "feature-scout").map(agent =>
        stageMove(`add-slot:${agent}`, agent, `Add ${nodeLabel(agent)} here`, () => addSlot(draftDefinition, agent, before, plan, context))),
      ...draftDefinition.steps.filter(step => isProjectSlot(step) || step === "assign-work").map(slot =>
        stageMove(`move-slot:${slot}`, slot, `Move ${nodeLabel(slot)} here`, () => moveSlot(draftDefinition, slot, before, plan, context))),
      ...missing.map(kind => stageMove(`add-node:${kind}`, kind, `Add ${nodeLabel(kind)}`, () => addNode(draftDefinition, kind, plan, context, before))),
      ...pipelines.filter(pipeline => pipeline.id !== id).map(pipeline => {
        const resolve = () => referencePickerChoice({ definition: draftDefinition, referenceId: pipeline.id, before, plan, context, bindings,
          automaticTargetName: automaticTarget === undefined ? undefined : names(automaticTarget) });
        const step = resolve();
        const duplicates = !step.ok && (step.reason === "a node appears twice" || step.reason === "a step appears twice");
        const known = pipeline.definition.steps.flatMap(kind => {
          const details = pickerStepDetails(kind);
          return details ? [{ title: nodeLabel(kind), details }] : [];
        });
        return {
          id: `pipeline:${pipeline.id}`, title: pipeline.name, label: `Insert pipeline: ${pipeline.name}`, kind: "pipeline" as const, resolve,
          available: step.ok, purposes: [...new Set(known.map(({ details }) => details.purpose))],
          terms: known.flatMap(({ title, details }) => [title, ...details.aliases]),
          output: known.length ? `Includes ${known.slice(0, 3).map(({ title }) => title).join(", ")}${known.length > 3 ? ` and ${known.length - 3} more` : ""}.` : undefined,
          reason: step.ok ? undefined : step.reason, conflict: duplicates,
          conflictReason: duplicates ? () => {
            const conflict = findInsertionConflicts(draftDefinition, pipeline.id, draftDefinitions);
            return conflict ? `Cannot add here. Already used: ${conflict.nodes.map(nodeLabel).join(", ")}. The same step cannot appear twice in one pipeline.` : undefined;
          } : undefined,
          reference: { id: pipeline.id, name: pipeline.name },
        };
      }),
    ];
  };
  const moves = edgeMenu.kind === "open" ? movesFor(edgeMenu.before) : [];
  const inspectedMove = edgeMenu.kind === "open" ? moves.find(move => move.id === edgeMenu.inspectedMoveId && move.conflict) : undefined;
  const inspectedReference = inspectedMove?.reference;
  const inspectedConflicts = inspectedReference ? findInsertionConflicts(draftDefinition, inspectedReference.id, draftDefinitions) : null;
  const conflictingSteps = new Set(inspectedConflicts?.stepIds ?? []);
  const conflictingNodes = new Set(inspectedConflicts?.nodes ?? []);
  const registerStep = (step: string, element: HTMLDivElement | null): void => {
    if (element) stepElements.current.set(step, element);
    else stepElements.current.delete(step);
  };
  const showConflicts = (id: string): void => {
    if (edgeMenu.kind !== "open") return;
    const reference = moves.find(move => move.id === id && move.conflict)?.reference;
    if (!reference) return;
    const conflicts = findInsertionConflicts(draftDefinition, reference.id, draftDefinitions);
    if (!conflicts) return;
    setEdgeMenu({ ...edgeMenu, inspectedMoveId: id });
    stepElements.current.get(conflicts.stepIds[0])?.scrollIntoView({ block: "nearest" });
  };
  const closePicker = (): void => {
    pickerTrigger.current?.focus();
    setEdgeMenu({ kind: "closed" });
  };
  const togglePicker = (before: string | null, trigger: HTMLButtonElement): void => {
    if (!canEdit || saving.current) return;
    pickerTrigger.current = trigger;
    if (edgeMenu.kind === "open" && edgeMenu.before === before) closePicker();
    else setEdgeMenu({ kind: "open", before });
  };
  const applyIfValid = (step: Step): void => {
    if (!editable || saving.current || !step.ok) return;
    setEditor(current => editPipelineDraft(current, step.definition)); setEdgeMenu({ kind: "closed" }); setConfirmingNoGate(false);
    onDirtyChange?.(JSON.stringify(step.definition) !== JSON.stringify(baseline.definition));
  };
  const onSave = (): void => {
    if (!canEdit || !dirty || !validation.ok || saving.current || editor.request.status !== "idle") return;
    if (ungated && !confirmingNoGate) { setConfirmingNoGate(true); return; }
    const started = beginPipelineSave(editor);
    if (started.request.status !== "saving") return;
    const input = { pipelineId, name, ...started.request.submitted };
    saving.current = true; setEditor(started); onBusyChange?.(true);
    startTransition(async () => {
      try {
        const result = await save(input);
        if (!alive.current) return;
        setEditor(current => finishPipelineSave(current, result));
        if (result.status === "error") toast.error(result.reason);
        else if (result.status === "success") {
          setConfirmingNoGate(false); setExternalChange(false);
          onDirtyChange?.(false); onSaved?.(result.pipelineId); toast.success("Pipeline saved");
        }
      } catch {
        if (!alive.current) return;
        setEditor(current => finishPipelineSave(current, { status: "unknown" }));
      } finally {
        saving.current = false;
        if (alive.current) onBusyChange?.(false);
      }
    });
  };
  const labelForGate = (gate: string): string => gateLabel(gate, names);
  const tooltipForGate = (gate: string, block: ReturnType<typeof expand> | null): string =>
    block === null ? gateTooltip(gate) : block.ok ? gateTooltip(gateId(block.graph.nodes[0])) : block.reason;
  const insertPanel = edgeMenu.kind === "open" && !expanded ? <PipelinePicker
    key={JSON.stringify(edgeMenu.before)}
    location={edgeMenu.before === null ? "At end" : labelForGate(gateId(edgeMenu.before))}
    moves={moves}
    preferred={preferredPickerPurpose(edgeMenu.before, edgeMenu.before === null ? draftDefinition.steps.at(-1) : draftDefinition.steps[draftDefinition.steps.indexOf(edgeMenu.before) - 1])}
    editable={canEdit}
    inspectedId={edgeMenu.inspectedMoveId}
    onConflict={showConflicts}
    onClose={closePicker}
    onApply={id => {
      if (!canEdit || saving.current) return "This draft cannot be edited now.";
      if (edgeMenu.before !== null && !draftDefinition.steps.includes(edgeMenu.before)) return "This position changed. Reopen the picker.";
      const move = moves.find(item => item.id === id);
      if (!move) return "This option changed. Reopen the picker.";
      const step = move.resolve();
      if (!step.ok) return step.reason;
      pickerTrigger.current?.focus();
      applyIfValid(step);
      return null;
    }}
  /> : null;
  return <div className="flex flex-col gap-4">
    {modelSettings && <WorkflowModels id={id} definition={draftDefinition} definitions={draftDefinitions} settings={modelSettings} disabled={!canEdit}
      onEdit={value => applyIfValid(check(value, plan, context))} />}
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={expanded} onChange={event => setExpanded(event.target.checked)} />Show expanded</label>
    <ol aria-label="Pipeline steps" className={cn("flex flex-col", expanded && "gap-2")}>
      {draftDefinition.steps.map(kind => {
        const target = refId(kind);
        const block = target === null ? null : expand(target, draftDefinitions);
        const hasConflict = conflictingSteps.has(kind);
        if (expanded) {
          const nodes = block?.ok ? block.graph.nodes : target === null ? [kind] : [];
          return <li key={kind}><div ref={element => registerStep(kind, element)}
            className={cn("flex flex-col gap-2 rounded-lg border border-edge p-3", hasConflict && "border-risk bg-risk-soft")}
            role="group" aria-label={target === null ? nodeLabel(kind) : names(target)} aria-describedby={hasConflict ? conflictDescriptionId : undefined}>
            {target !== null ? <span className="text-xs text-quiet">{names(target)}</span> : null}
            {nodes.map(node => <div key={node} className={cn("flex flex-wrap items-center gap-2 text-sm", conflictingNodes.has(node) && "text-risk")}>{expandedDraft?.ok && expandedDraft.graph.gates.includes(gateId(node)) ? <Chip tone="mine">{gateLabel(gateId(node))}</Chip> : null}<span>{nodeLabel(node)}</span>{conflictingNodes.has(node) ? <span className="text-xs">Already used</span> : null}</div>)}
            {block && !block.ok ? <span className="text-xs text-risk">{block.reason}</span> : null}
          </div></li>;
        }
        const before = gateId(kind);
        const gate = draftDefinition.gates.includes(before) ? before : null;
        const removable = target !== null || !context.mustRun.includes(id) || !REQUIRED_NODES.includes(kind);
        const swappable = hasTwoTailSteps && TAIL_NODES.includes(kind);
        const removeStep = canEdit && removable ? removeNode(draftDefinition, kind, plan, context) : null;
        return <li key={kind} className="flex flex-col">
          <EdgeSlot gate={gate} autoLabel={target === null ? autoEdgeLabel(kind) : null}
            label={labelForGate(before)} tooltip={gate === null ? undefined : tooltipForGate(gate, block)} editable={canEdit} open={edgeMenu.kind === "open" && edgeMenu.before === kind}
            onToggle={trigger => togglePicker(kind, trigger)}
            removeGateStep={canEdit && gate !== null ? removeGate(draftDefinition, gate, plan, context) : null} onApply={applyIfValid} />
          {edgeMenu.kind === "open" && edgeMenu.before === kind ? <div className="ml-4 border-l border-rule pb-2 pl-4">{insertPanel}</div> : null}
          <div ref={element => registerStep(kind, element)} role="group" aria-label={target === null ? nodeLabel(kind) : names(target)}
            aria-describedby={hasConflict ? conflictDescriptionId : undefined}
            className={cn("flex flex-col gap-1 rounded-lg", hasConflict && "outline-2 outline-offset-2 outline-risk")}>
          {target === null ? <NodeCard kind={kind} roster={roster} required={!removable && !swappable}
            removeStep={removeStep}
            swapStep={swappable ? swapStep : null} onApply={applyIfValid} />
            : <ReferencedPipelineCard name={names(target)} block={block} busy={busy || pending}
              removeStep={removeStep} onOpen={() => onSelect?.(target)} onApply={applyIfValid} />}
          {hasConflict ? <span className="px-1 text-xs text-risk">Already used{target !== null && block?.ok ? `: ${block.graph.nodes.filter(node => conflictingNodes.has(node)).map(nodeLabel).join(", ")}` : ""}</span> : null}
          </div>
        </li>;
      })}
    </ol>
    {inspectedReference && inspectedConflicts ? <p id={conflictDescriptionId} role="status" className="rounded-lg border border-risk bg-risk-soft px-3 py-2 text-sm text-risk">
      Cannot add {inspectedReference.name} here. Already used: {inspectedConflicts.nodes.map(nodeLabel).join(", ")}. The same step cannot appear twice in one pipeline.
    </p> : null}
    {editable && !expanded ? <Button size="sm" className="self-start" disabled={!canEdit} aria-expanded={edgeMenu.kind === "open" && edgeMenu.before === null} onClick={event => togglePicker(null, event.currentTarget)}>{draftDefinition.steps.length ? "Add at end" : "Add first step"}</Button> : null}
    {edgeMenu.kind === "open" && edgeMenu.before === null ? insertPanel : null}
    {draftDefinition.steps.includes("assign-work") ? <label className="flex flex-col gap-2 text-sm">Assign work: selection policy
      <textarea aria-label="Selection policy" rows={4} maxLength={3000} disabled={!canEdit} value={draftDefinition.selectionPolicy ?? DEFAULT_SELECTION_POLICY}
        onChange={event => applyIfValid({ ok: true, definition: { ...draftDefinition, selectionPolicy: event.target.value } })}
        className="rounded-md border border-edge bg-paper p-3" />
      <span className="text-xs text-quiet">State the goal, priority order and tie-break rule. Every assignment records Source evidence, candidate comparisons and readiness. Missing evidence waits for clarification.</span>
    </label> : null}
    {affected.length ? <p className="text-xs text-quiet">Also changes: {affected.map(names).join(", ")}</p> : null}
    {!validation.ok ? <p className="text-xs text-risk">{validation.reason}</p> : null}
    {ungated ? <p className="text-xs text-risk">No approval gates: these steps continue automatically once the run starts.</p> : null}
    {!editable ? <p className="text-xs text-quiet">{unavailableReason ?? PIPELINE_EDIT_PLAN_GATE}</p> : null}
    {editable || dirty || recoveryMessage !== null || externalChange ? <div className="flex items-center gap-3">
      {editable ? <Button variant="mine" disabled={!dirty || !canEdit || !validation.ok || recoveryMessage !== null} onClick={onSave}>{busy || pending ? "Saving…" : confirmingNoGate ? "Save without a gate" : "Save"}</Button> : null}
      {dirty || recoveryMessage !== null || externalChange ? <Button disabled={busy || pending} onClick={() => {
        if (saving.current) return;
        if (recoveryMessage !== null || externalChange) { window.location.reload(); return; }
        setEditor(discardPipelineDraft); setConfirmingNoGate(false); onDirtyChange?.(false);
      }}>{recoveryMessage !== null || externalChange ? "Discard changes and reload" : "Discard changes"}</Button> : null}
    </div> : null}
    {recoveryMessage ? <p role="alert" className="text-xs text-risk">{recoveryMessage}</p> : null}
    {externalChange ? <p role="alert" className="text-xs text-risk">The saved pipelines changed. Your draft is still here. The preview uses the latest references. Discard changes and reload to edit the latest saved definition.</p> : null}
    <details className="text-sm"><summary className="cursor-pointer text-xs text-quiet hover:text-ink">Read as text</summary>
      {savedGraph.ok ? <ol className="mt-2 flex flex-col gap-1">{sequence(savedGraph.graph).map((node, index) => <li key={node}>{index + 1}. {node.startsWith("before-") ? `${gateLabel(node)} — you` : nodeLabel(node)}</li>)}</ol> : <p>{savedGraph.reason}</p>}
    </details>
  </div>;
}

function ReferencedPipelineCard({ name, block, busy, removeStep, onOpen, onApply }: {
  name: string;
  block: ReturnType<typeof expand> | null;
  busy: boolean;
  removeStep: Step | null;
  onOpen: () => void;
  onApply: (step: Step) => void;
}) {
  return <div className="flex flex-col gap-2 rounded-lg border border-edge bg-field px-3 py-2.5">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <span className="text-sm font-medium">{name}</span>
      <div className="flex items-center gap-3">
        <Button size="sm" disabled={busy} onClick={onOpen}>Open pipeline</Button>
        {removeStep !== null ? <Button size="sm" disabled={!removeStep.ok} onClick={() => onApply(removeStep)}>Remove</Button> : null}
      </div>
    </div>
    <details><summary className="cursor-pointer text-xs text-quiet">{block?.ok ? block.graph.nodes.length : "?"} steps</summary>
      {block?.ok ? <ol className="mt-2 flex flex-col gap-2 text-xs">{block.graph.nodes.map(node => <li key={node}>{block.graph.gates.includes(gateId(node)) ? `${gateLabel(gateId(node))} · ` : ""}{nodeLabel(node)}</li>)}</ol> : <p className="mt-2 text-xs text-risk">{block && !block.ok ? block.reason : "Pipeline not found"}</p>}
    </details>
  </div>;
}

function EdgeSlot({
  gate,
  label,
  tooltip,
  autoLabel,
  editable,
  open,
  onToggle,
  removeGateStep,
  onApply,
}: {
  gate: string | null;
  label?: string;
  tooltip?: string;
  autoLabel: string | null;
  editable: boolean;
  open: boolean;
  onToggle: (trigger: HTMLButtonElement) => void;
  removeGateStep: Step | null;
  onApply: (step: Step) => void;
}) {
  const insert = editable ? <button
    type="button"
    aria-label={label === undefined ? "Insert step" : `Insert ${label}`}
    aria-expanded={open}
    onClick={event => onToggle(event.currentTarget)}
    className={cn(
      "rounded-md border px-2 py-0.5 text-center text-xs",
      open ? "border-mine bg-mine-soft text-mine" : "border-rule text-quiet",
    )}
  >
    +
  </button> : null;
  if (gate !== null) {
    return (
      <div className="ml-4 border-l border-rule py-2 pl-4">
        <div title={tooltip ?? gateTooltip(gate)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-edge bg-mine-soft px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="mine">Gate · you</Chip>
            <span className="text-sm font-medium">{label ?? gateLabel(gate)}</span>
          </div>
          {removeGateStep !== null ? <div className="flex items-center gap-3"><Button
            size="sm"
            disabled={!removeGateStep.ok}
            title={removeGateStep.ok ? undefined : removeGateStep.reason}
            onClick={() => onApply(removeGateStep)}
          >
            Remove
          </Button>{insert}</div> : null}
        </div>
      </div>
    );
  }
  return (
    <div className="ml-4 flex min-h-9 items-center gap-3 border-l border-rule py-1.5 pl-4">
      {autoLabel ? <span className="text-xs text-quiet">{autoLabel}</span> : null}
      {insert}
    </div>
  );
}

function NodeCard({
  kind,
  roster,
  required,
  removeStep,
  swapStep,
  onApply,
}: {
  kind: string;
  roster: string[];
  required: boolean;
  removeStep: Step | null;
  swapStep: Step | null;
  onApply: (step: Step) => void;
}) {
  const agent = nodeAgentLabel(kind, roster);
  const description = kind === "assign-work" ? "Select backlog items, assign agents, and add them to the board." : ["work-discoverer", "feature-scout"].includes(agent) ? "Find new work and add it to the backlog with supporting evidence." : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-rule bg-paper px-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium">{nodeLabel(kind)}</span>
        <span className="text-xs text-quiet">{description ?? (kind === "accept" ? "the main loop" : agent === "" ? "nobody yet" : agent)}</span>
      </div>
      {removeStep !== null || swapStep !== null ? (
        <div className="flex gap-2">
          {removeStep !== null ? (
            <Button
              size="sm"
              disabled={!removeStep.ok}
              title={removeStep.ok ? undefined : removeStep.reason}
              onClick={() => onApply(removeStep)}
            >
              Remove
            </Button>
          ) : null}
          {swapStep !== null ? (
            <Button
              size="sm"
              disabled={!swapStep.ok}
              title={swapStep.ok ? undefined : swapStep.reason}
              onClick={() => onApply(swapStep)}
            >
              Swap
            </Button>
          ) : null}
        </div>
      ) : null}
      {required ? <span className="text-xs text-quiet">required</span> : null}
    </div>
  );
}
