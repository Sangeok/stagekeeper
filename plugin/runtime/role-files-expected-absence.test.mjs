import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createRoleFiles, isExactFilePath, isInitialFileAbsence, RolePathMissingError } from "./role-files.mjs";

it("matches a canonical absolute file path, with alternate separators only on Windows", () => {
  const directory = process.platform === "win32" ? "C:\\work" : "/work";
  const target = path.join(directory, "report.md");
  const sep = path.sep;

  assert.equal(isExactFilePath(target, target), true);
  for (const invalid of [null, { path: target }, "report.md", `${directory}${sep}.${sep}report.md`,
    `${directory}${sep}folder${sep}..${sep}report.md`, `${directory}${sep}${sep}report.md`, `${target}${sep}`,
    `${target}\0`, `${target}\u0085`, `${target}${"x".repeat(4096)}`, path.parse(target).root]) {
    assert.equal(isExactFilePath(invalid, target), false);
    assert.equal(isExactFilePath(invalid, invalid), false);
  }
  assert.equal(isExactFilePath(path.join(directory, "Report.md"), target), false);

  if (process.platform === "win32") {
    assert.equal(isExactFilePath("C:/work/report.md", target), true);
    assert.equal(isExactFilePath(target, "C:/work/report.md"), true);
    for (const invalid of ["C:work\\report.md", "\\work\\report.md", "\\\\host\\share\\report.md", "\\\\?\\C:\\work\\report.md",
      "C:\\work\\report.md:stream", "C:\\work\\report.md.", "C:\\work\\report.md ", "C:\\work\\NUL.md", "C:/work/COM¹.md", "C:\\work\\report?.md"]) {
      assert.equal(isExactFilePath(invalid, invalid), false);
    }
  } else {
    assert.equal(isExactFilePath("/work\\report.md", "/work\\report.md"), false);
    assert.equal(isExactFilePath("//work/report.md", "//work/report.md"), false);
  }
});

it("reports a removed file as ordinary absence after successfully reading or writing it", t => {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "harness-absence-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const filesystem = { ":root": "deny", [root]: "write" };
  const files = createRoleFiles(filesystem, "main-loop");
  const read = (broker, target) => broker.call("role_file_read", { path: target });
  const previouslyRead = path.join(root, "read.md"), previouslyWritten = path.join(root, "written.md");

  assert.throws(() => read(files, previouslyRead), error => error instanceof RolePathMissingError && isInitialFileAbsence(error));
  writeFileSync(previouslyRead, "first");
  assert.equal(read(files, previouslyRead).text, "first");
  assert.equal(files.call("role_file_write", { path: previouslyWritten, expectedHash: null, content: "second" }).bytes, 6);
  for (const target of [previouslyRead, previouslyWritten]) {
    rmSync(target);
    assert.throws(() => read(files, target), error => {
      assert.equal(error instanceof RolePathMissingError, true);
      assert.equal(error.previouslyObserved, true);
      assert.equal(isInitialFileAbsence(error), false);
      assert.equal(error.message.includes(target), false);
      return true;
    });
  }

  files.close();
  const other = createRoleFiles(filesystem, "main-loop");
  t.after(() => other.close());
  assert.throws(() => read(other, previouslyRead), error => error instanceof RolePathMissingError && isInitialFileAbsence(error));
  assert.equal(isInitialFileAbsence({ name: "RolePathMissingError" }), false);
  assert.throws(() => read(files, previouslyRead), /Role file operation unavailable/);
});
