"use client";
import { useState, useTransition } from "react";
import { nodeLabel } from "@/fsd/entities/pipeline";
import { Button } from "@/fsd/shared/ui/button";
import { ConfirmPanel } from "@/fsd/shared/ui/confirm-panel";
import type { RecipeRef } from "@harness/app-core/pipeline/recipe-contract";

type Recipe = { recipeId: string; revision: number; title: string; purpose: string; tags: string[] };
type Binding = { pipelineId: string; recipeId: string; revision: number; revokedAt: Date | null; pipeline: { name: string; archivedAt: Date | null } };
type Choice = { ref: RecipeRef; mode: "copy" | "include" };
type Upgrade = { pipelineId: string; revision: number };
type Result<T> = Promise<{ ok: true; item: T } | { ok: false; reason: string }>;
type Definition = { steps: string[]; gates: string[] };
type ImportPreview = { title: string; definition: Definition; key: string };
type UpgradePreview = { key: string; fromRevision: number; current: Definition; target: ImportPreview };
type SharedRecipeActions = {
  preview: (input: Choice) => Result<ImportPreview>;
  import: (input: Choice, key: string, name: string) => Result<{ id: string }>;
  previewUpgrade: (input: Upgrade) => Result<UpgradePreview>;
  upgrade: (input: Upgrade, key: string) => Result<{ id: string }>;
  revoke: (id: string) => Result<null>;
};
type Preview = { kind: "import"; input: Choice; data: ImportPreview }
  | { kind: "upgrade"; input: Upgrade; data: UpgradePreview };

function Steps({ steps, gates }: { steps: string[]; gates: string[] }) {
  return <ol className="list-decimal pl-5">{steps.map(step => <li key={step}>
    {gates.includes(`before-${step}`) ? "Owner approval before " : ""}{nodeLabel(step)}
  </li>)}</ol>;
}

export function SharedRecipeLibrary({ recipes, bindings, editable, actions }: { recipes: Recipe[]; bindings: Binding[]; editable: boolean; actions: SharedRecipeActions }) {
  const [query, setQuery] = useState(""), [limit, setLimit] = useState(20);
  const [preview, setPreview] = useState<Preview | null>(null), [name, setName] = useState("");
  const [revoking, setRevoking] = useState<Binding | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, startTransition] = useTransition();
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const matching = recipes.filter(recipe => terms.every(term => [recipe.title, recipe.purpose, ...recipe.tags].join(" ").toLocaleLowerCase().includes(term)));
  const run = (work: () => Promise<void>) => {
    if (busy) return;
    setMessage(null);
    startTransition(async () => {
      try { await work(); }
      catch { setMessage({ text: "The result couldn't be confirmed. Refresh before trying again.", error: true }); setPreview(null); }
    });
  };
  function openImport(input: Choice) {
    run(async () => {
      const result = await actions.preview(input);
      if (!result.ok) { setMessage({ text: result.reason, error: true }); return; }
      setName(result.item.title);
      setPreview({ kind: "import", input, data: result.item });
    });
  }
  function openUpgrade(input: Upgrade) {
    run(async () => {
      const result = await actions.previewUpgrade(input);
      if (!result.ok) { setMessage({ text: result.reason, error: true }); return; }
      setPreview({ kind: "upgrade", input, data: result.item });
    });
  }
  function apply() {
    if (!preview) return;
    run(async () => {
      const result = preview.kind === "import"
        ? await actions.import(preview.input, preview.data.key, name)
        : await actions.upgrade(preview.input, preview.data.key);
      if (!result.ok) { setMessage({ text: result.reason, error: true }); return; }
      setPreview(null);
      setMessage({ text: "Saved to this project. No run was started.", error: false });
    });
  }
  return <details className="rounded-lg border border-edge p-4 text-sm">
    <summary className="cursor-pointer font-medium">Shared recipe library</summary>
    <div className="mt-4 flex flex-col gap-3">
      <p className="text-quiet">A copy is yours to edit. A link uses a specific published revision. Neither starts work or changes Run rules.</p>
      <input aria-label="Search shared recipes" placeholder="Search by name, purpose, or tag" value={query} onChange={event => { setQuery(event.target.value); setLimit(20); }} className="max-w-md rounded border border-edge p-2" />
      {!matching.length ? <p className="text-quiet">No published recipes match.</p> : <ul className="flex flex-col gap-2">
        {matching.slice(0, limit).map(recipe => <li key={`${recipe.recipeId}@${recipe.revision}`} className="flex flex-wrap justify-between gap-2 border-b border-edge pb-2">
          <div><strong>{recipe.title}</strong> · Revision {recipe.revision}<p className="text-quiet">{recipe.purpose}{recipe.tags.length ? ` · ${recipe.tags.join(", ")}` : ""}</p></div>
          {editable ? <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => openImport({ ref: { id: recipe.recipeId, revision: recipe.revision }, mode: "copy" })}>Preview copy</Button>
            <Button size="sm" disabled={busy} onClick={() => openImport({ ref: { id: recipe.recipeId, revision: recipe.revision }, mode: "include" })}>Preview link</Button></div> : null}
        </li>)}</ul>}
      {matching.length > limit ? <Button size="sm" className="self-start" onClick={() => setLimit(current => current + 20)}>Show more recipes</Button> : null}
      {bindings.length ? <ul className="flex flex-col gap-2" aria-label="Project recipe links">
        {bindings.map(binding => <li key={binding.pipelineId} className="flex flex-wrap items-center gap-2">
          <span>{binding.pipeline.name} · Revision {binding.revision}{binding.revokedAt ? " · Revoked" : binding.pipeline.archivedAt ? " · Archived" : ""}</span>
          {editable && !binding.revokedAt ? <>
            {!binding.pipeline.archivedAt && recipes.filter(recipe => recipe.recipeId === binding.recipeId && recipe.revision > binding.revision).map(recipe =>
              <Button key={recipe.revision} size="sm" disabled={busy} onClick={() => openUpgrade({ pipelineId: binding.pipelineId, revision: recipe.revision })}>Preview revision {recipe.revision}</Button>)}
            <Button size="sm" disabled={busy} onClick={() => setRevoking(binding)}>Revoke link</Button>
          </> : null}
        </li>)}</ul> : null}
      {preview ? <section aria-label="Shared recipe preview" className="flex flex-col gap-2 rounded border border-edge p-3">
        {preview.kind === "import" ? <>
          <strong>{preview.input.mode === "copy" ? "Independent copy" : "Pinned link"} · Revision {preview.input.ref.revision}</strong>
          <Steps {...preview.data.definition} />
          <label>Project name <input className="rounded border border-edge p-1" value={name} maxLength={40} onChange={event => setName(event.target.value)} /></label>
        </> : <>
          <strong>Revision {preview.data.fromRevision} → {preview.input.revision}</strong>
          <div className="flex flex-wrap gap-5"><div>Current<Steps steps={preview.data.current.steps} gates={preview.data.current.gates} /></div><div>New<Steps {...preview.data.target.definition} /></div></div>
          <p>Only future starts use this change. Previously started runs stay on their pinned revision while its permissions remain valid.</p>
        </>}
        <p>Connection required: this project&apos;s selected development repository. Run checks the chosen work and workspace again.</p>
        <div className="flex gap-2"><Button size="sm" disabled={busy || (preview.kind === "import" && !name.trim())} onClick={apply}>{preview.kind === "import" ? "Add to project" : "Apply upgrade"}</Button>
          <Button size="sm" disabled={busy} onClick={() => setPreview(null)}>Cancel</Button></div>
      </section> : null}
      {revoking ? <ConfirmPanel label="Revoke recipe link" title={<>Revoke {revoking.pipeline.name}?</>} action="Revoke link" busyAction="Revoking…" busy={busy}
        onCancel={() => setRevoking(null)} onConfirm={() => run(async () => {
          const result = await actions.revoke(revoking.pipelineId);
          if (!result.ok) { setMessage({ text: result.reason, error: true }); return; }
          setRevoking(null); setMessage({ text: "Recipe link revoked. Run history was kept.", error: false });
        })}>New and unfinished runs using this link cannot continue. Independent copies are unaffected.</ConfirmPanel> : null}
      {message ? <p role={message.error ? "alert" : "status"} className={message.error ? "text-risk" : "text-quiet"}>{message.text}</p> : null}
    </div>
  </details>;
}
