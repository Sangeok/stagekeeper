import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canDiscard, canPropose, canRecordValidation, checkText, findRule, isOpen, STATUSES } from "./transitions.mjs";

describe("transitions", () => {
  it("gates are human-only", () => {
    assert.equal(findRule("human", "proposed", "planning").kind, "gate") ;
    assert.equal(findRule("human", "in_review", "implementing").kind, "gate");
    assert.equal(findRule("agent", "proposed", "planning"), null);
    assert.equal(findRule("agent", "in_review", "implementing"), null);
    assert.equal(findRule("pipeline", "proposed", "planning").kind, "auto");
    assert.equal(findRule("pipeline", "in_review", "implementing").kind, "auto");
    assert.equal(findRule("pipeline", "planning", "in_review"), null);
    assert.equal(findRule("pipeline", "in_review", "planning"), null);
  });
  it("agent transitions and their prerequisites", () => {
    const plan = findRule("agent", "planning", "in_review");
    assert.equal(plan.kind, "plan"); assert.equal(plan.requiresPlan, true) ;
    const done = findRule("pipeline", "implementing", "done");
    assert.equal(done.kind, "auto"); assert.equal(done.requiresResult, true); assert.equal(done.requiresReport, true);
    assert.equal(findRule("agent", "planning", "on_hold").requiresResult, true);
    assert.equal(findRule("agent", "implementing", "on_hold").requiresResult, true);
    assert.equal(findRule("human", "implementing", "done"), null);
  });
  it("an agent parks in-review work on hold with a result and cannot leave review any other way", () => {
    const hold = findRule("agent", "in_review", "on_hold");
    assert.equal(hold.kind, "hold"); assert.equal(hold.requiresResult, true); assert.equal(hold.clearsValidation, undefined);
    for (const s of ["proposed", "planning", "implementing", "done"]) assert.equal(findRule("agent", "in_review", s), null, s);
    assert.equal(findRule("agent", "proposed", "on_hold"), null);
  });
  it("human rejects: bounce clears validation, hold needs result, resume", () => {
    const bounce = findRule("human", "in_review", "planning");
    assert.equal(bounce.kind, "bounce"); assert.equal(bounce.clearsValidation, true);
    assert.equal(findRule("human", "proposed", "on_hold").requiresResult, true);
    assert.equal(findRule("human", "in_review", "on_hold").requiresResult, true);
    assert.equal(findRule("human", "on_hold", "planning").clearsValidation, true);
    assert.equal(findRule("human", "on_hold", "implementing").kind, "resume");
    assert.equal(findRule("human", "proposed", "planning").clearsValidation, undefined);
  });
  it("done leaves only by a human reopen with a reason; agents never leave done", () => {
    const back = findRule("human", "done", "implementing");
    assert.equal(back.kind, "reopen"); assert.equal(back.requiresResult, true); assert.equal(back.clearsValidation, undefined);
    const replan = findRule("human", "done", "planning");
    assert.equal(replan.kind, "reopen"); assert.equal(replan.requiresResult, true); assert.equal(replan.clearsValidation, true);
    for (const s of ["proposed", "in_review", "done", "on_hold"]) assert.equal(findRule("human", "done", s), null, s);
    for (const s of STATUSES) assert.equal(findRule("agent", "done", s), null, s);
    assert.equal(isOpen("done"), false);
    assert.equal(findRule("human", "__proto__", "planning"), null);
    assert.equal(findRule("agent", "planning", "toString"), null);
    assert.equal(findRule("human", "승인대기", "planning"), null);
  });
  it("discard only from proposed/in_review", () => {
    assert.equal(canDiscard("proposed"), true); assert.equal(canDiscard("in_review"), true);
    assert.equal(canDiscard("implementing"), false); assert.equal(canDiscard("on_hold"), false);
  });
  it("open = not done/on_hold; propose cap 2; validation only in in_review", () => {
    assert.equal(isOpen("proposed"), true); assert.equal(isOpen("done"), false); assert.equal(isOpen("on_hold"), false);
    assert.equal(canPropose(0), true); assert.equal(canPropose(1), true); assert.equal(canPropose(2), false);
    assert.equal(canRecordValidation("in_review"), true); assert.equal(canRecordValidation("implementing"), false);
  });
  it("150-char fields", () => {
    assert.equal(checkText("reason", "x".repeat(150)), null);
    assert.equal(checkText("reason", "x".repeat(151)), "reason: must be 150 characters or fewer (got 151; cut at least 1)");
    assert.equal(checkText("validation", "x".repeat(157)), "validation: must be 150 characters or fewer (got 157; cut at least 7)");
    assert.match(checkText("result", ""), /empty/);
  });
});
