import assert from "node:assert/strict";
import { it } from "node:test";
import { addNode } from "./rail-state";
import { PICKER_PAGE_SIZE, pickerPurposes, pickerStepDetails, preferredPickerPurpose, selectPickerEntries, type PickerEntry } from "./picker-catalog";

function option(id: string, fields: Partial<PickerEntry> = {}): PickerEntry {
  return { id, title: id, label: id, kind: "step", purposes: [], terms: [], available: true, ...fields };
}
const qa = option("qa", { title: "QA" });
const defaults = { query: "", purpose: "", kind: "" } as const;

it("keeps all 1,000 entries reachable and finds a pipeline without purpose metadata by name", () => {
  const rows = Array.from({ length: 1_000 }, (_, index) =>
    option(`Recorded pipeline ${index}`, { kind: "pipeline", available: index < 900 }));
  const browse = selectPickerEntries(rows, defaults);
  assert.equal(PICKER_PAGE_SIZE, 10);
  assert.equal(browse.slice(0, PICKER_PAGE_SIZE).length, 10);
  assert.deepEqual(new Set(browse.map(row => row.id)), new Set(rows.map(row => row.id)));
  const named = selectPickerEntries(rows, { ...defaults, query: "Recorded pipeline 999" });
  assert.deepEqual(named.map(row => row.id), ["Recorded pipeline 999"]);
  assert.equal(named[0].available, false);
});

it("places compatible candidates with the position’s suggested purpose first without hiding the rest", () => {
  const prepare = option("verify", { purposes: ["prepare"] });
  const review = { ...qa, purposes: ["review" as const] };
  const blocked = option("review-moved", { purposes: ["review"], available: false });
  const entries = [prepare, blocked, review];
  const preferred = preferredPickerPurpose("accept", "implement");
  assert.equal(preferred, "review");
  assert.deepEqual(selectPickerEntries(entries, { ...defaults, preferred }).map(row => row.id), ["qa", "verify", "review-moved"]);
  assert.deepEqual(pickerPurposes(entries, preferred).map(([purpose]) => purpose), ["review", "prepare"]);
  assert.deepEqual(selectPickerEntries(entries, { ...defaults, purpose: "review" }).map(row => row.id), ["qa", "review-moved"]);
});

it("matches known aliases, exact incompatible names and type independently", () => {
  const details = pickerStepDetails("qa");
  assert.ok(details);
  const rows = [{ ...qa, available: false, terms: details.aliases }, option("Release QA", { kind: "pipeline", terms: details.aliases })];
  assert.deepEqual(selectPickerEntries(rows, { ...defaults, query: " ＱＡ " }).map(row => row.id), ["qa", "Release QA"]);
  assert.deepEqual(selectPickerEntries(rows, { ...defaults, query: "quality assurance", kind: "step" }).map(row => row.id), ["qa"]);
  assert.deepEqual(selectPickerEntries(rows, { ...defaults, query: "unregistered phrase" }), []);
  assert.equal(pickerStepDetails("unregistered-step"), undefined);
});

it("does not insert at the end when the explicit anchor is gone", () => {
  const prior = { steps: ["plan", "implement", "doc-auditor"], gates: ["before-plan"] };
  assert.deepEqual(addNode(prior, "qa", "pro", undefined, "accept"), { ok: false, reason: "unknown destination" });
  const atEnd = addNode(prior, "qa", "pro", undefined, null);
  assert.ok(atEnd.ok);
  assert.deepEqual(atEnd.definition.steps, ["plan", "implement", "doc-auditor", "qa"]);
  assert.deepEqual(prior.steps, ["plan", "implement", "doc-auditor"]);
});
