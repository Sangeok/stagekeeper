import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createRoleFiles, RolePathMissingError } from "../role-files.mjs";
import { qaBoardInputs, qaInputPaths } from "./input-paths.mjs";

const key = "K-17";
const filenames = {
  configuration: "harness.json",
  runbook: "docs/harness/codex-runbook.md",
  scenarios: "docs/qa/selected scenarios.md",
  plan: `docs/plans/${key}.md`,
  implementationReport: `docs/agents/app-dev/${key}.md`,
};

function fixture(t) {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "qa-input-paths-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
    { encoding: "utf8", stdio: "pipe" }).trim();
  const write = (name, content) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  };
  git("init", "-q"); git("config", "commit.gpgsign", "false");
  for (const [kind, name] of Object.entries(filenames)) {
    if (kind !== "implementationReport") write(name, kind);
  }
  git("add", "."); git("commit", "-qm", "Approve plan");
  const planCommit = git("rev-parse", "HEAD");
  write(filenames.implementationReport, "IMPLEMENTATION_BODY_CANARY");
  const oldQa = `docs/agents/qa-verifier/${key}.md`;
  write(oldQa, "PRIOR_QA_CANARY");
  git("add", "."); git("commit", "-qm", "Report implementation");
  const target = git("rev-parse", "HEAD");
  const report = { actor: "app-dev", agentRunId: "development-run", boardItemId: "item", path: filenames.implementationReport, commit: target };
  const board = { id: "item", backlogItem: { key }, agent: report.actor, planPath: filenames.plan, planCommit,
    reports: [report, { actor: "qa-verifier", agentRunId: "qa-run", path: oldQa, qa: { verdict: "PRIOR_QA_CANARY" } }] };
  const input = { client: "codex", binding: { root }, config: { qa: { scenariosPath: filenames.scenarios }, workspaces: [{ agent: report.actor }] } };
  const dispatch = { agent: "qa-verifier", key, agentKey: key, entry: { runId: "pipeline", entryId: "entry", slotId: "qa" } };
  const broker = createRoleFiles({ ":root": "deny", [root]: "read", [path.join(root, "docs/denied")]: "deny" }, dispatch.agent);
  t.after(() => broker.close());
  const inputs = (value = board, commit = target) => qaBoardInputs(input.config, key, value, commit);
  const paths = (role = dispatch, references = inputs()) => qaInputPaths(input, role, references, broker);
  return { root, git, write, input, dispatch, board, report, target, broker, paths, inputs };
}

it("supplies only the confirmed input paths for a fresh Codex QA role", t => {
  const f = fixture(t), paths = f.paths();
  assert.deepEqual(paths, Object.fromEntries(Object.entries(filenames).map(([name, relative]) => [name, path.join(f.root, relative)])));
  assert.doesNotMatch(JSON.stringify(paths), /BODY_CANARY|PRIOR_QA_CANARY|qa-verifier/);
  for (const target of Object.values(paths)) {
    assert.equal(f.broker.call("role_file_read", { path: target }).path, target);
  }
  assert.equal(f.paths({ ...f.dispatch, roleClient: "claude" }), undefined);
  assert.equal(f.paths({ ...f.dispatch, agent: "impl-verifier" }), undefined);
  assert.equal(f.paths({ ...f.dispatch, agentKey: "OTHER" }), undefined);
  assert.equal(f.paths({ ...f.dispatch, entry: { ...f.dispatch.entry, runId: "" } }), undefined);
  assert.equal(f.paths({ ...f.dispatch, commitHandoff: { path: `docs/agents/qa-verifier/${key}.md` } }), undefined);
});

it("requires the same board item, canonical plan and current bound developer report", t => {
  const f = fixture(t), show = (board, commit) => f.paths(f.dispatch, f.inputs(board, commit));
  assert.deepEqual(Object.keys(show({ ...f.board, backlogItem: { key: "OTHER" } })), ["configuration", "runbook", "scenarios"]);
  assert.equal(show({ ...f.board, planPath: "docs/plans/OTHER.md" }).plan, undefined);
  assert.equal(show({ ...f.board, planCommit: "a".repeat(40) }).plan, undefined);
  assert.equal(show(f.board, f.board.planCommit).implementationReport, undefined);
  for (const override of [
    { actor: "qa-verifier" }, { agentRunId: null }, { boardItemId: "other" }, { path: "docs/agents/app-dev/OTHER.md" },
    { path: `docs/agents/qa-verifier/${key}.md` }, { qa: { verdict: "fail" } }, { commit: "a".repeat(40) }, { isAcceptance: true },
  ]) {
    assert.equal(show({ ...f.board, reports: [{ ...f.report, ...override }] }).implementationReport, undefined);
  }
  assert.equal(show({ ...f.board, reports: [f.report, { ...f.report, path: "docs/agents/app-dev/OTHER.md" }] }).implementationReport, undefined);
  assert.equal(show({ ...f.board, reports: [{ ...f.report, commit: f.board.planCommit }] }, f.board.planCommit).implementationReport, undefined);
  const priorVerdict = `docs/agents/main-loop/${key}.md`;
  f.input.config.workspaces.push({ agent: "main-loop" });
  assert.equal(f.inputs({ ...f.board, agent: "main-loop", reports: [{ ...f.report, actor: "main-loop", path: priorVerdict }] }).implementationReport, undefined);
  f.write(filenames.plan, "Unapproved plan");
  f.write(filenames.implementationReport, "Altered report");
  assert.deepEqual(Object.keys(f.paths()), ["configuration", "runbook", "scenarios"]);
});

it("keeps a confirmed missing location visible to QA and excludes aliases, directories and protected paths", t => {
  const f = fixture(t), scenario = relative => {
    f.input.config.qa.scenariosPath = relative;
    return f.paths().scenarios;
  };
  const missing = "docs/qa/missing/scenarios.md", absolute = path.join(f.root, missing);
  assert.equal(scenario(missing), absolute);
  assert.throws(() => f.broker.call("role_file_read", { path: absolute }), RolePathMissingError);
  assert.equal(scenario("docs/qa"), undefined);
  for (const file of ["docs/harness/sample scenarios.md", "docs/plans/scenarios.md", "docs/agents/app-dev/support/scenarios.md"]) {
    f.write(file, "Configured test scenarios");
    assert.equal(scenario(file), path.join(f.root, file));
  }
  const archivedReport = "docs/qa/historical report.md";
  f.write(archivedReport, "An old report");
  f.input.config.qa.scenariosPath = archivedReport;
  assert.equal(f.paths(f.dispatch, f.inputs({ ...f.board, reports: [...f.board.reports, { path: archivedReport }] })).scenarios, undefined);
  for (const file of ["docs/denied/scenarios.md", ".env", "docs/qa/.aws/config", "docs/harness/codex-package.json",
    `docs/agents/qa-verifier/${key}.md`, `docs/plans/${key}.md`, "docs/plans/ITEM-02.md", "../other.md", "/outside", "C:/outside",
    "C:relative", "docs\\qa\\scenarios.md", "//host/share/path", "docs/qa/CON.txt", "docs/qa/NUL .txt", "docs/qa/scenario.md:stream", "docs/qa/file.md ", "docs/qa/file.md.", "docs/./qa/scenarios.md"]) {
    assert.equal(scenario(file), undefined, file);
  }
  const realDirectory = path.join(f.root, "docs/qa");
  symlinkSync(realDirectory, path.join(f.root, "docs/alias"), process.platform === "win32" ? "junction" : "dir");
  assert.equal(scenario("docs/alias/selected scenarios.md"), undefined);
  assert.equal(scenario("docs/alias/missing.md"), undefined);
  linkSync(path.join(f.root, filenames.scenarios), path.join(f.root, "docs/qa/alternate.md"));
  assert.equal(scenario("docs/qa/alternate.md"), undefined);
});
