import assert from "node:assert/strict";
import { test } from "node:test";
import { basisChanges, basisDigest, decide, readHeld, screenVerdict } from "./verdict.mjs";

const answer = (number, verdict) => ({ number, verdict, seen: "" });
const check = (text, target = "/a", width = 375) => ({ number: 1, target, width, text });
const basis = (texts, scenes = {}) => ({ checks: texts.map(text => check(text)), scenes });

test("a screen matches only when every item held; one not held is a mismatch, and any other gap is incomplete", () => {
  assert.equal(screenVerdict([answer(1, "held"), answer(2, "held")]), "match");
  assert.equal(screenVerdict([answer(1, "missing"), answer(2, "not_held")]), "mismatch");
  assert.equal(screenVerdict([answer(1, "held"), answer(2, "absent")]), "incomplete");
  assert.equal(screenVerdict([answer(1, "held"), answer(2, "missing")]), "incomplete");
  assert.equal(screenVerdict([]), "incomplete");
});

test("the basis digest follows the screen, width and words of the items and the scenes, not their order or number", () => {
  const first = { checks: [check("A"), check("B")], scenes: { "scene:x": "1", "/a": null } };
  const same = { checks: [{ ...check("B"), number: 9 }, check("A")], scenes: { "/a": null, "scene:x": "1" } };
  assert.equal(basisDigest(first), basisDigest(same));
  for (const other of [{ ...first, checks: [check("A"), check("B.")] }, { ...first, checks: [check("A"), check("B", "/a", 1280)] }, { ...first, checks: [check("A"), check("B", "/b")] }, { ...first, scenes: { "scene:x": "2", "/a": null } }]) {
    assert.notEqual(basisDigest(first), basisDigest(other));
  }
});

test("a stop holds its items: added items are free, and a dropped item or changed scene stops a pass until it is confirmed or restored", () => {
  const a = basis(["A"], { "scene:x": "1" });
  const more = basis(["A", "B"], { "scene:x": "1" });
  const other = basis(["B"], { "scene:x": "1" });
  const steps = basis(["A"], { "scene:x": "2" });
  const outcome = (change, held = null) => {
    const { stop, reasons, held: kept } = decide({ screens: [{ verdict: "match" }], unanswered: [], undeclared: false, failure: null, current: a, held, ...change });
    return { stop, reasons, held: kept };
  };
  const wrong = [{ verdict: "mismatch" }];
  assert.deepEqual(outcome({}), { stop: false, reasons: [], held: null });
  assert.deepEqual(outcome({ screens: [...wrong, { verdict: "not-listed" }], unanswered: [check("A")], undeclared: true }), { stop: true, reasons: ["undeclared", "uncovered", "mismatch", "no-scene"], held: a });
  assert.deepEqual(outcome({ current: more }, a), { stop: false, reasons: [], held: null });
  assert.deepEqual(outcome({ current: more, screens: wrong }, a), { stop: true, reasons: ["mismatch"], held: more });
  assert.deepEqual(outcome({ current: other }, a), { stop: true, reasons: ["basis-changed"], held: a });
  assert.deepEqual(outcome({ current: other, screens: wrong }, a), { stop: true, reasons: ["mismatch"], held: a });
  assert.deepEqual(outcome({ current: steps }, a), { stop: true, reasons: ["basis-changed"], held: a });
  assert.deepEqual(outcome({}, a), { stop: false, reasons: [], held: null });
  assert.deepEqual(outcome({ failure: "the model call failed", current: null }, a), { stop: true, reasons: ["failure"], held: a });
});

test("held items are read only when they have the digest that was held", () => {
  const held = basis(["A"], { "/a": null });
  const heldBasis = basisDigest(held);
  assert.equal(readHeld({ held, heldBasis }), held);
  for (const wrong of [{ held: basis(["B"]), heldBasis }, { held, heldBasis: "f".repeat(64) }, { heldBasis }, { held: { checks: [{}], scenes: {} }, heldBasis }, { held: { checks: [], scenes: null }, heldBasis }]) assert.equal(readHeld(wrong), null);
});

test("the changes list removed and added items with their screen and width, and kept scenes with other steps", () => {
  const held = { checks: [check("Same"), check("Old", "scene:x")], scenes: { "scene:x": "1", "scene:gone": "1", "/a": null } };
  const current = { checks: [check("New", "scene:x", 1280), check("Same")], scenes: { "scene:x": "2", "/a": null, "scene:new": "3" } };
  assert.deepEqual(basisChanges(held, current), { removed: ["scene:x at 375px: Old"], added: ["scene:x at 1280px: New"], scenes: ["scene:x"] });
});
