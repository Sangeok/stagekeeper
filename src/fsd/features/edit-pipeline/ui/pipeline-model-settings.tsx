"use client";

import { useRef, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/fsd/shared/ui/button";
import { Select } from "@/fsd/shared/ui/field";
import { dispatcherFor, expand, type Definition, type Definitions } from "@harness/app-core/pipeline/pipeline.mjs";
import { legacySlotId, type ModelPolicy } from "@harness/app-core/pipeline/model-policy.mjs";
import { resolveModelTarget, type ModelDefaults, type ModelTarget, type ExecutionClient } from "@harness/shared/execution/model-selection.mjs";
import type { ActionResult } from "@/fsd/shared/api/result";
import { CLIENT_NAMES } from "../model/client-name";
import { NEW_PIPELINE_ID } from "../model/pipeline-draft-state";

export type ProjectModelSettings = {
  defaults: ModelDefaults; revision: number;
  catalogs: { host: string; client: string; models: string[]; observedAt: Date }[];
};
export type SaveModels = (revision: number, defaults: ModelDefaults) => Promise<ActionResult<number>>;

function ModelSelect({ client, value, settings, disabled, onChange }: {
  client: ExecutionClient; value: string | null; settings: ProjectModelSettings; disabled: boolean; onChange: (model: string | null) => void;
}) {
  const models = [...new Set(settings.catalogs.filter(row => row.client === client).flatMap(row => row.models))];
  if (value && !models.includes(value)) models.push(value);
  return <Select aria-label={CLIENT_NAMES[client] + " model"} disabled={disabled} value={value ?? ""} onChange={event => onChange(event.target.value || null)}>
    <option value="">Default model</option>{models.map(id => <option key={id}>{id}</option>)}
  </Select>;
}

export function ProjectModelDefaults({ settings, save, editable }: { settings: ProjectModelSettings; save: SaveModels; editable: boolean }) {
  const [defaults, setDefaults] = useState(settings.defaults);
  const [saving, start] = useTransition();
  const router = useRouter();
  const submitting = useRef(false);
  return <details className="rounded border border-edge p-3">
    <summary>Project model defaults</summary>
    <div className="mt-3 flex flex-wrap items-end gap-3">
      {(["claude", "codex"] as const).map(client => <label className="flex flex-col gap-1 text-sm" key={client}>{CLIENT_NAMES[client]}
        <ModelSelect client={client} value={defaults[client]} settings={settings} disabled={!editable || saving}
          onChange={model => setDefaults(current => ({ ...current, [client]: model }))} />
      </label>)}
      <Button size="sm" disabled={!editable || saving || (defaults.claude === settings.defaults.claude && defaults.codex === settings.defaults.codex)} onClick={() => {
        if (submitting.current) return;
        submitting.current = true; start(async () => {
        try {
          const result = await save(settings.revision, defaults);
          if (!result.success) toast.error(result.error); else toast.success("Model defaults saved");
        } catch (error) {
          unstable_rethrow(error);
          toast.error("Could not confirm the save. Reload to check the current defaults.");
        } finally { submitting.current = false; }
        router.refresh();
      }); }}>Save defaults</Button>
    </div>
    {settings.catalogs.length ? <ul className="mt-2 text-xs text-quiet">{settings.catalogs.map(row =>
      <li key={row.host + "/" + row.client}>{row.host} · {row.client} · {new Date(row.observedAt).toISOString()}</li>)}</ul>
      : <p className="mt-2 text-sm">Run Stagekeeper init in your client to sync its available models.</p>}
  </details>;
}

function TargetSelect({ label, inherit, value, settings, disabled, onChange }: {
  label: string; inherit: string; value: ModelTarget | null; settings: ProjectModelSettings; disabled: boolean; onChange: (target: ModelTarget | null) => void;
}) {
  return <fieldset disabled={disabled} className="flex flex-wrap items-center gap-2">
    <legend className="text-sm font-medium">{label}</legend>
    <Select aria-label={label + " client"} value={value?.client ?? ""} onChange={event => {
      const client = event.target.value;
      onChange(client === "claude" || client === "codex" ? { client, model: null } : null);
    }}><option value="">{inherit}</option><option value="claude">{CLIENT_NAMES.claude}</option><option value="codex">{CLIENT_NAMES.codex}</option></Select>
    {value && <ModelSelect client={value.client} value={value.model} settings={settings} disabled={disabled} onChange={model => onChange({ ...value, model })} />}
  </fieldset>;
}

export function editableModelPolicy(id: string, definition: Definition): ModelPolicy {
  return definition.modelPolicy ?? { version: 1, workflow: null, slots: Object.fromEntries(definition.steps.map(step =>
    [step, id === NEW_PIPELINE_ID ? crypto.randomUUID() : legacySlotId(id, step)])), overrides: {} };
}

export function WorkflowModels({ id, definitions, definition, settings, disabled, onEdit }: {
  id: string; definitions: Definitions; definition: Definition; settings: ProjectModelSettings; disabled: boolean; onEdit: (value: Definition) => void;
}) {
  const policy = editableModelPolicy(id, definition);
  const withPolicy = { ...definition, modelPolicy: policy };
  const graph = expand(id, { ...definitions, [id]: withPolicy });
  const roles = graph.ok ? graph.graph.modelRouting?.roles : null;
  const display = (target: ModelTarget) => CLIENT_NAMES[target.client] + " · " + (target.model ?? "client default");
  return <details className="rounded border border-edge p-3"><summary>Workflow and role models</summary><div className="mt-3 grid gap-3">
    <TargetSelect label="Workflow default" inherit="Use starting client" value={policy.workflow} settings={settings} disabled={disabled}
      onChange={workflow => onEdit({ ...definition, modelPolicy: { ...policy, workflow } })} />
    {Object.entries(roles ?? {}).filter(([step]) => dispatcherFor(step, "workspace agent") !== null).map(([step, slot]) =>
      <div key={slot.path}>
        <TargetSelect label={step === "verify" ? "Independent plan verifier" : step} inherit="Inherit" value={policy.overrides[slot.path] ?? null} settings={settings} disabled={disabled}
          onChange={choice => {
            const overrides = { ...policy.overrides };
            if (choice) overrides[slot.path] = choice; else delete overrides[slot.path];
            onEdit({ ...definition, modelPolicy: { ...policy, overrides } });
          }} />
        <span className="text-xs text-quiet">{policy.overrides[slot.path] ? "Step" : slot.target ? "Included step" : policy.workflow ? "Workflow" : "Starting client"} · {slot.target || policy.workflow
          ? display(resolveModelTarget("codex", settings.defaults, policy.workflow, slot.target))
          : (["claude", "codex"] as const).map(client => display(resolveModelTarget(client, settings.defaults))).join(" / ")}</span>
      </div>)}
  </div></details>;
}
