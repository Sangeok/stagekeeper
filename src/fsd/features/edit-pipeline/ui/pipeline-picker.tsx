import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/fsd/shared/ui/button";
import { PICKER_PAGE_SIZE, pickerPurposes, selectPickerEntries, type PickerEntry, type PickerPurpose } from "../model/picker-catalog";

export type PickerMove = PickerEntry & { output?: string; runHint?: string; reason?: string; conflict?: boolean; conflictReason?: () => string | undefined };

export function PipelinePicker({ location, moves, preferred, editable, inspectedId, onApply, onConflict, onClose }: {
  location: string;
  moves: readonly PickerMove[];
  preferred?: PickerPurpose;
  editable: boolean;
  inspectedId?: string;
  onApply: (id: string) => string | null;
  onConflict: (id: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [purpose, setPurpose] = useState<PickerPurpose | "">("");
  const [kind, setKind] = useState<PickerEntry["kind"] | "">("");
  const [limit, setLimit] = useState(PICKER_PAGE_SIZE);
  const [tried, setTried] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const resultList = useRef<HTMLUListElement>(null);
  const revealAt = useRef<number | null>(null);
  useEffect(() => { search.current?.focus(); }, []);
  const labelId = useId();
  const matches = selectPickerEntries(moves, { query, purpose, kind, preferred: purpose ? undefined : preferred });
  const visible = matches.slice(0, limit);
  const choices = pickerPurposes(moves, preferred);
  useEffect(() => {
    if (revealAt.current === null) return;
    const row = resultList.current?.children.item(revealAt.current);
    if (row instanceof HTMLElement) row.focus();
    revealAt.current = null;
  }, [visible.length]);

  return <section aria-labelledby={labelId} className="flex w-full max-w-md flex-col gap-2 rounded-md border border-edge bg-paper p-3"
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id={labelId} className="text-sm font-medium">Add to this pipeline</h3>
      <Button size="sm" type="button" onClick={onClose}>Close picker</Button>
    </div>
    <p className="text-xs text-quiet">{location}</p>
    <label className="flex flex-col gap-1 text-xs">Search steps and pipelines
      <input ref={search} type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(PICKER_PAGE_SIZE); }}
        className="min-w-0 rounded-md border border-edge bg-paper px-2 py-1 text-sm" />
    </label>
    {choices.length > 0 ? <div role="group" aria-label="Choose a purpose" className="flex flex-wrap gap-1">
      {([["", "Any purpose"], ...choices] as const).map(([id, title]) => <Button key={id} type="button" size="sm" aria-pressed={purpose === id}
        variant={purpose === id ? "mine-outline" : "quiet"} onClick={() => { setPurpose(id); setLimit(PICKER_PAGE_SIZE); }}>{title}</Button>)}
    </div> : null}
    <label className="flex flex-wrap items-center gap-2 text-xs">Show
      <select value={kind} onChange={event => { setKind(event.target.value === "step" || event.target.value === "pipeline" ? event.target.value : ""); setLimit(PICKER_PAGE_SIZE); }}
        className="rounded-md border border-edge bg-paper px-2 py-1 text-xs">
        <option value="">Steps and pipelines</option><option value="step">Steps</option><option value="pipeline">Pipelines</option>
      </select>
    </label>
    <p className="text-xs text-quiet">Find a project pipeline by its name or the steps it directly includes.</p>
    <p className="text-xs text-quiet">This checks what fits here. Run checks the selected work’s inputs and access.</p>
    <p role="status" className="text-xs text-quiet">{matches.length ? `Showing ${visible.length} of ${matches.length} matches.` : "No matches. Try another search or clear a filter."}</p>
    {tried ? <p role="alert" className="text-xs text-risk">{tried}</p> : null}
    {visible.length ? <ul ref={resultList} aria-label="Matching steps and pipelines" className="flex flex-col gap-2">{visible.map(move => <li key={move.id} tabIndex={-1} className="flex min-w-0 flex-col gap-1 rounded-md border border-rule p-2">
      <p className="text-xs text-quiet">{move.kind === "pipeline" ? "Project pipeline" : "Step"} · {move.available ? "Fits here" : "Does not fit here"}</p>
      <button type="button" disabled={!editable || !move.available} className="break-words rounded px-1 py-1 text-left text-sm hover:bg-field disabled:opacity-50"
        onClick={() => { const failure = onApply(move.id); if (failure) setTried(failure); }}>{move.label}</button>
      {move.output ? <p className="break-words text-xs text-quiet">{move.output}</p> : null}
      {move.runHint ? <p className="break-words text-xs text-quiet">{move.runHint}</p> : null}
      {move.reason ? <p className="break-words text-xs text-risk">{move.conflictReason?.() ?? move.reason}</p> : null}
      {move.conflict ? <Button size="sm" type="button" disabled={!editable} aria-pressed={inspectedId === move.id}
        aria-label={`Show conflicting steps for ${move.title}`} variant="quiet" className="self-start" onClick={() => onConflict(move.id)}>Show conflicting steps</Button> : null}
    </li>)}</ul> : null}
    {matches.length > limit ? <Button size="sm" type="button" className="self-start" onClick={() => { revealAt.current = visible.length; setLimit(current => current + PICKER_PAGE_SIZE); }}>Show more</Button> : null}
  </section>;
}
