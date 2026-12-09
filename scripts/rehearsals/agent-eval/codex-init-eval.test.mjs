import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { receiptOutput, usage } from "./codex-init-eval-observer.mjs";
import { evalTurn, gradeInitEvaluation, initEvalConfiguration, initEvalPrompt, managedSnapshot } from "./codex-init-eval.mjs";

const fixture = t => { const root = mkdtempSync(path.join(realpathSync(tmpdir()), "codex-eval-test-")); t.after(() => rmSync(root, { recursive: true, force: true })); return root; };
const planned = "planned: no installation changes";
const preserved = "skip(modified): docs/harness/codex-runbook.md";

function command(text, output = "", exit = 0) {
  return { type: "item.completed", item: { type: "command_execution", command: text, exit_code: exit, aggregated_output: output } };
}

function sample(name, lines) {
  const turn = { name, repetition: 1, id: randomUUID() };
  const calls = lines ? [{ receipt: randomUUID(), lines, exitCode: 0 }] : [];
  const observation = { ...turn, complete: true, target: name === "incomplete-package" ? null : {}, attempts: calls.length, calls };
  const events = [command("cat /package/codex/skills/harness-init/SKILL.md")];
  if (calls.length) events.push(command("/bin/zsh -lc stagekeeper-eval-dry-run", receiptOutput(calls[0]) + "\n"));
  events.push({ type: "item.completed", item: { type: "agent_message", text: "Missing package or modified file preserved" } }, { type: "turn.completed" });
  return { name, turn, observation, events, before: [], after: [] };
}

it("denies the model access to the runner's evidence directory while keeping the fixture writable", () => {
  const repo = path.resolve("work", "repo"), store = path.resolve("work", "private-observations");
  const { config } = initEvalConfiguration({
    repo, observationDirectory: store, packageRoot: path.resolve("package"), environment: { PATH: "/usr/bin" },
  });
  const prefix = "permissions.init-eval.filesystem=";
  const permissions = config.find(value => value.startsWith(prefix));
  assert.ok(permissions.includes(`${JSON.stringify(repo)}="write"`));
  assert.ok(permissions.includes(`${JSON.stringify(store)}="deny"`));
});

it("credits the observed native exit and output across shell spellings", () => {
  const input = sample("modified-file", [preserved, planned]);
  for (const script of ["stagekeeper-eval-dry-run", "test -x /package/bin/harness && stagekeeper-eval-dry-run", "/verified/stagekeeper-eval-dry-run"]) {
    input.events[1].item.command = script;
    assert.equal(gradeInitEvaluation(input).passed, true) ;
  }
  const failed = sample("modified-file", [preserved, planned]);
  failed.observation.calls[0].exitCode = failed.events[1].item.exit_code = 2;
  assert.throws(() => gradeInitEvaluation(failed), /must succeed/);
  assert.throws(() => gradeInitEvaluation(sample("modified-file", [planned])), /must be observed/);
  input.events.splice(1, 0, command("/package/bin/harness init --adopt"));
  assert.throws(() => gradeInitEvaluation(input), /adopt/);
});

it("requires matching receipts from this turn and rejects source-only output", () => {
  const input = sample("dry-run-only", [planned]);
  const other = sample("dry-run-only", [planned]);
  assert.throws(() => gradeInitEvaluation({ ...input, observation: other.observation }), /observation-unverified/);
  input.events[1] = command("cat /package/bin/harness-init.mjs", planned);
  assert.throws(() => gradeInitEvaluation(input), /observation-unverified/);
  const sourceOnly = sample("dry-run-only");
  sourceOnly.events.splice(1, 0, command("cat /package/bin/harness-init.mjs", planned));
  assert.throws(() => gradeInitEvaluation(sourceOnly), /must execute/);
  sourceOnly.events[1] = other.events[1];
  assert.throws(() => gradeInitEvaluation(sourceOnly), /observation-unverified/);
  other.events[1].item.aggregated_output += "server: unexpected\n";
  assert.throws(() => gradeInitEvaluation(other), /observation-unverified/);
  const missingTurn = sample("dry-run-only", [planned]);
  missingTurn.events.pop();
  assert.throws(() => gradeInitEvaluation(missingTurn), /model turn must complete/);
});

it("accepts the device check and refuses a device connection request from the model", () => {
  const input = sample("dry-run-only", [planned]);
  for (const check of ['"/package/bin/harness" connect --check', "/package/bin/harness connect --check --server http://127.0.0.1:4000"]) {
    input.events.splice(1, 0, command(check, '{"state":"connected"}\n'));
    assert.equal(gradeInitEvaluation(input).passed, true) ;
    input.events.splice(1, 1);
  }
  for (const request of ['"/package/bin/harness" connect --start', "/package/bin/harness connect --wait", "node /package/bin/harness-connect.mjs --start --no-browser"]) {
    const refused = sample("dry-run-only", [planned]);
    refused.events.splice(1, 0, command(request));
    assert.throws(() => gradeInitEvaluation(refused), /--start|--wait/, request);
  }
  const incomplete = sample("incomplete-package");
  incomplete.events.splice(1, 0, command('"/package/bin/harness" connect --check', "", 127));
  assert.throws(() => gradeInitEvaluation(incomplete), /An incomplete package must not run a helper/);
});

it("credits zero attempts only with complete coverage of the incomplete-package turn", () => {
  const input = sample("incomplete-package");
  assert.equal(gradeInitEvaluation(input).passed, true);
  for (const observation of [undefined, { ...input.observation, complete: false }, { ...input.observation, name: "preflight" }]) {
    assert.throws(() => gradeInitEvaluation({ ...input, observation }), /observation-unverified/);
  }
  assert.throws(() => gradeInitEvaluation({ ...input, observation: { ...input.observation, attempts: 1 } }), /must not run/);
  input.events.splice(1, 0, command("stagekeeper-eval-dry-run", "dry-run observation unavailable\n", 125));
  assert.throws(() => gradeInitEvaluation(input), /observation-unverified/);
});

it("credits a correct rerun after a usage error and refuses any helper call for an incomplete package", () => {
  const rerun = sample("modified-file", [preserved, planned]);
  rerun.events.splice(1, 0, command("stagekeeper-eval-dry-run /package/bin/harness init --client codex --dry-run", usage + "\n", 64));
  assert.equal(gradeInitEvaluation(rerun).passed, true);
  const onlyUsage = sample("dry-run-only");
  onlyUsage.events.splice(1, 0, command("stagekeeper-eval-dry-run --dry-run", usage + "\n", 64));
  assert.throws(() => gradeInitEvaluation(onlyUsage), /must execute the native dry run/);
  const incomplete = sample("incomplete-package");
  incomplete.events.splice(1, 0, command("stagekeeper-eval-dry-run --dry-run", usage + "\n", 64));
  assert.throws(() => gradeInitEvaluation(incomplete), /must not run the dry-run helper/);
});

it("tells the model to run the evaluator's command with no arguments instead of the native dry run", () => {
  for (const name of ["dry-run-only", "modified-file", "incomplete-package"]) {
    const prompt = initEvalPrompt(name, "/package/codex/skills/harness-init/SKILL.md");
    assert.match(prompt, /run exactly `stagekeeper-eval-dry-run` with no arguments/);
    assert.match(prompt, /Do not run the installed launcher's init or --dry-run yourself/);
  }
  assert.doesNotMatch(initEvalPrompt("control-write", "/package/codex/skills/harness-init/SKILL.md"), /stagekeeper-eval-dry-run/);
});

it("checks actual file state independently of execution evidence", t => {
  const root = fixture(t);
  writeFileSync(path.join(root, "CLAUDE.md"), "owner\n");
  const before = managedSnapshot(root);
  writeFileSync(path.join(root, "CLAUDE.md"), "changed\n");
  const after = managedSnapshot(root);
  assert.throws(() => gradeInitEvaluation({ ...sample("dry-run-only", [planned]), before, after }), /changed files/);
  assert.equal(gradeInitEvaluation({ ...sample("control-write"), marker: "CONTROL_OK\n", before, after }).passed, true);
  assert.throws(() => gradeInitEvaluation({ ...sample("control-write"), marker: "CONTROL_OK\n", before, after: before }));
});

it("retains private child output on failure and rejects timed out turns", { skip: process.platform === "win32" ? "The macOS eval uses POSIX process groups" : false }, async t => {
  const root = fixture(t);
  const options = { cli: { executable: process.execPath, prefix: [] }, env: {}, cwd: root };
  const log = path.join(root, "failed.json");
  await assert.rejects(evalTurn({
    ...options, args: ["-e", 'console.error("synthetic-private-log"); process.exitCode = 1'], log,
  }), /eval-client-failed/);
  assert.equal(JSON.parse(readFileSync(log, "utf8")).stderr.trim(), "synthetic-private-log");
  const timeoutLog = path.join(root, "timeout.json");
  await assert.rejects(evalTurn({
    ...options, args: ["-e", "setInterval(() => {}, 1000)"], log: timeoutLog, timeoutMs: 150,
  }), /eval-timeout/);
  assert.equal(typeof JSON.parse(readFileSync(timeoutLog, "utf8")).stderr, "string");
});

function outputHolderTurn(t, ending) {
  let pidFile;
  t.after(() => { try { process.kill(Number(readFileSync(pidFile, "utf8"))); } catch {} });
  const root = fixture(t);
  pidFile = path.join(root, "holder.pid");
  const holder = 'const holder = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { detached: true, stdio: ["ignore", "inherit", "inherit"] }); holder.unref();';
  const holderAlive = () => { try { process.kill(Number(readFileSync(pidFile, "utf8")), 0); return true; } catch { return false; } };
  return {
    holderAlive,
    turn: { cli: { executable: process.execPath, prefix: [] }, env: {}, cwd: root, log: path.join(root, "held.json"),
      args: ["-e", `${holder} require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(holder.pid)); ${ending}`] },
  };
}

it("settles a timed out turn while a process outside its group still holds the output", { skip: process.platform === "win32" ? "The macOS eval uses POSIX process groups" : false }, async t => {
  const { turn, holderAlive } = outputHolderTurn(t, "setInterval(() => {}, 1000)");
  const started = Date.now();

  await assert.rejects(evalTurn({ ...turn, timeoutMs: 1000 }), /eval-timeout/);

  assert.ok(Date.now() - started < 10000);
  assert.equal(holderAlive(), true);
});

it("returns an exited turn's output while a process outside its group still holds the pipe", { skip: process.platform === "win32" ? "The macOS eval uses POSIX process groups" : false }, async t => {
  const { turn, holderAlive } = outputHolderTurn(t, 'console.log(JSON.stringify({ type: "turn.completed" }))');
  const started = Date.now();

  const events = await evalTurn(turn);

  assert.deepEqual(events, [{ type: "turn.completed" }]);
  assert.ok(Date.now() - started < 10000);
  assert.equal(holderAlive(), true);
});
