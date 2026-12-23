import assert from "node:assert/strict";
import { test } from "node:test";
import { basisChanges, basisDigest, decide, missingScenes, readHeldText, screenVerdict } from "./verdict.mjs";

const answer = (number, verdict) => ({ number, verdict, seen: "" });

test("a screen with any statement not held is a mismatch, else one held statement makes it a match, else it is not checked", () => {
  assert.equal(screenVerdict([answer(1, "held"), answer(2, "not_held")]), "mismatch");
  assert.equal(screenVerdict([answer(1, "held"), answer(2, "absent")]), "match");
  assert.equal(screenVerdict([answer(1, "absent")]), "not-checked");
  assert.equal(screenVerdict([]), "not-checked");
});

test("omitted answers make the screen incomplete unless an actual mismatch was reported", () => {
  assert.equal(screenVerdict([answer(1, "missing"), answer(2, "not_held")]), "mismatch");
  assert.equal(screenVerdict([answer(1, "held"), answer(2, "missing")]), "incomplete");
  assert.equal(screenVerdict([answer(1, "missing")]), "incomplete");
});

test("only Summary statements that say the screen changes need a screen that answered them", () => {
  const statements = [
    { number: 1, summary: true, changes: true },
    { number: 2, summary: true, changes: true },
    { number: 3, summary: true, changes: false },
    { number: 4, summary: false, changes: true },
  ];
  const screens = [{ answers: [answer(1, "not_held"), answer(2, "absent"), answer(3, "absent"), answer(4, "absent")] }, { answers: [] }];
  assert.deepEqual(missingScenes(statements, screens).map(statement => statement.number), [2]);
});

test("the basis digest changes with the Summary or a linked document but not with source ids", () => {
  const summary = { id: "summary", path: null, text: "A" };
  const doc = { id: "doc-1", path: "docs/bugs/active/x.md", text: "B" };
  assert.equal(basisDigest([summary, doc]), basisDigest([summary, { ...doc, id: "doc-9" }]));
  assert.notEqual(basisDigest([summary, doc]), basisDigest([{ ...summary, text: "A." }, doc]));
  assert.match(basisDigest([]), /^[0-9a-f]{64}$/);
});

test("a stop keeps the basis it stopped under, so a later pass under another basis stops until the screens pass under that basis", () => {
  const match = [{ verdict: "match" }];
  const mismatch = [{ verdict: "mismatch" }];
  assert.deepEqual(decide({ screens: match, noScene: [], failure: null, digest: "A", previous: null }), { stop: false, reasons: [], heldBasis: null });
  assert.deepEqual(decide({ screens: mismatch, noScene: [{}], failure: null, digest: "A", previous: null }), { stop: true, reasons: ["mismatch", "no-scene"], heldBasis: "A" });
  assert.deepEqual(decide({ screens: match, noScene: [], failure: null, digest: "B", previous: { heldBasis: "A" } }), { stop: true, reasons: ["basis-changed"], heldBasis: "A" });
  assert.deepEqual(decide({ screens: mismatch, noScene: [], failure: null, digest: "B", previous: { heldBasis: "A" } }), { stop: true, reasons: ["mismatch"], heldBasis: "A" });
  assert.deepEqual(decide({ screens: match, noScene: [], failure: null, digest: "A", previous: { heldBasis: "A" } }), { stop: false, reasons: [], heldBasis: null });
  assert.deepEqual(decide({ screens: match, noScene: [], failure: null, digest: "B", previous: { heldBasis: null } }), { stop: false, reasons: [], heldBasis: null });
  assert.deepEqual(decide({ screens: [], noScene: [], failure: "the model call failed", digest: null, previous: { heldBasis: "A" } }), { stop: true, reasons: ["failure"], heldBasis: "A" });
});

test("the held text is read from the judgment that stopped or carried on, and only when it has the held digest", () => {
  const sources = [{ id: "summary", path: null, text: "A" }];
  const heldBasis = basisDigest(sources);
  const other = [{ id: "summary", path: null, text: "B" }];
  assert.deepEqual(readHeldText({ heldBasis, basis: { digest: heldBasis, sources } }).sources, sources);
  assert.deepEqual(readHeldText({ heldBasis, heldBasisText: { sources }, basis: { digest: basisDigest(other), sources: other } }), { sources });
  assert.equal(readHeldText({ heldBasis, basis: { digest: basisDigest(other), sources: other } }), null);
  assert.equal(readHeldText({ heldBasis, heldBasisText: { sources: other } }), null);
  assert.equal(readHeldText({ heldBasis }), null);
});

test("the changes list removed and added lines for each text, moved lines as no change, and scenes with other steps", () => {
  const source = (id, path, text) => ({ id, path, text });
  const check = statement => ({ source: "summary", statement, target: "scene:remove" });
  const held = {
    sources: [source("summary", null, "- Same.\n- Old.\n- Twice.\n- Twice."), source("doc-1", "docs/bugs/active/x.md", "Gone.")],
    screenChecks: { checks: [check("Old.")], subjects: [{ target: "scene:remove", sceneDigest: "1" }, { target: "/a", sceneDigest: null }] },
  };
  const current = {
    sources: [source("summary", null, "- New.\n- Twice.\n- Same.")],
    screenChecks: { checks: [check("New.")], subjects: [{ target: "scene:remove", sceneDigest: "2" }, { target: "/a", sceneDigest: null }, { target: "scene:new", sceneDigest: "3" }] },
  };
  assert.deepEqual(basisChanges(held, current), {
    sections: [
      { name: "Summary", removed: ["- Old.", "- Twice."], added: ["- New."] },
      { name: "docs/bugs/active/x.md", removed: ["Gone."], added: [] },
      { name: "Screen checks", removed: ["scene:remove: Old."], added: ["scene:remove: New."] },
    ],
    scenes: ["scene:remove"],
  });
  assert.equal(basisChanges(null, current), null);
});
