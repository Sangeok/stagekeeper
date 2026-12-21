import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function runFinalizer(context) {
  const file = ts.createSourceFile("run.mjs", readFileSync(new URL("./run.mjs", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const run = file.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === "runQaHandoff");
  const connect = run.body.statements.at(-1).expression.arguments[0];
  const finalizer = connect.body.statements.find(node => ts.isTryStatement(node)).finallyBlock;
  return runInNewContext(`(async () => { try { throw originalFailure; } finally ${finalizer.getText(file)} })()`, context);
}

for (const cleanupFails of [false, true]) {
  test(`keeps the QA failure contract when ledger diagnostics throw and runner cleanup ${cleanupFails ? "fails" : "succeeds"}`, async () => {
    const events = [];
    const db = {}, checkedFixture = {}, context = {};
    const originalFailure = new Error("failed QA report");
    const cleanupFailure = new Error("runner still held");
    const result = runFinalizer({
      db, checkedFixture, context, originalFailure, projectId: "fixture-project",
      owner: { async close(database, projectId) {
        assert.equal(database, db);
        assert.equal(projectId, "fixture-project");
        events.push("release");
        if (cleanupFails) throw cleanupFailure;
      } },
      live: { cleanup() { events.push("scratch"); } },
      diagnostics: { async captureLedger(database, request, fixture) {
        assert.equal(database, db);
        assert.equal(request, context);
        assert.equal(fixture, checkedFixture);
        events.push("ledger");
        throw new Error("private diagnostic data");
      } },
    });
    await assert.rejects(result, error => {
      if (cleanupFails) {
        assert.equal(error.cleanupFailed, true);
        assert.equal(error.errors.length, 1);
        assert.equal(error.errors[0], cleanupFailure);
      } else assert.equal(error, originalFailure);
      return true;
    });
    assert.deepEqual(events, ["release", "scratch", "ledger"]);
  });
}
