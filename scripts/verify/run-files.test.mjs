import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { removeRun, runFiles, verifyRoot } from "./run-files.mjs";

test("run paths stay inside the runs folder and other run ids are refused before any removal", () => {
  const base = join("/", "tmp", "base");

  assert.equal(runFiles("mx0abc12", base).dir, join(verifyRoot(base), "runs", "mx0abc12")) ;
  for (const runId of ["", "..", "../evidence", "a/b", "A1", "mx0 abc"]) {
    assert.throws(() => runFiles(runId, base), /invalid run id/);
    assert.throws(() => removeRun(runId, base), /invalid run id/);
  }
});
