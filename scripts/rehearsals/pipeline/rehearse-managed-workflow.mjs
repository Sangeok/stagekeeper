import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { validateTestDatabase } from "../../lib/test-database.mjs";
import { withPrisma } from "../../lib/prisma.ts";
import { childEnvironment } from "../../../plugin/runtime/codex-server.mjs";
import { runnerHost } from "../../../plugin/runtime/runner-client.mjs";
import { nativeBundleCommand } from "../shared-distribution-contract.mjs";
import { git } from "../support/repository-fixture.ts";
import { startSmokeServer } from "../support/smoke-server.mjs";
import { codexModel, claudeAlias, createMixedFixture, startMixedFixture, startPlanningFixture, submitVerifyFixturePlan, checkAssignmentFixtureResult, checkDeveloperFixtureResult, checkVerifyFixtureResult, approveFixtureImplementation } from "./mixed-workflow-fixture.mjs";
import { installFixtureClient, installFixtureVerifier } from "../support/install-model-client.mjs";
import { finishRehearsal, observeManagedStep } from "./managed-step-result.mjs";
import { verifyMixedWorkflow } from "./verify-role-model-workflow.ts";
import { rehearseAcceptanceCase, seedAcceptanceNotes } from "./acceptance-fixture.mjs";
import { mixedAssignmentWait, mixedHoldRecipient, mixedItemHold } from "./mixed-item-hold.mjs";

const key = "ITEM-01";
const execute = promisify(execFile);
const maxSteps = 12;
const limit = 45 * 60000;

export function parseMixedOptions(args, env) {
  const { values } = parseArgs({ args, options: { bundle: { type: "string" }, "prepare-only": { type: "boolean" }, "run-models": { type: "boolean" }, "scout-case": { type: "string" }, "assign-case": { type: "string" }, "plan-case": { type: "string" }, "implement-case": { type: "string" }, "accept-case": { type: "string" }, "verify-case": { type: "string" }, "first-step": { type: "boolean" }, "verify-only": { type: "boolean" }, "accept-only": { type: "boolean" }, "check-api-login": { type: "boolean" } } });
  assert.ok(values.bundle && path.isAbsolute(values.bundle));
  assert.ok(!values["first-step"] || values["run-models"], "--first-step requires --run-models.");
  assert.ok(!values["verify-only"] || (values["run-models"] && !values["first-step"]), "--verify-only requires --run-models and a single verify stage.");
  assert.ok(!values["check-api-login"] || values["prepare-only"], "--check-api-login requires --prepare-only.");
  const scoutCase = values["scout-case"], verifyCase = values["verify-case"];
  const planCase = values["plan-case"], implementCase = values["implement-case"];
  const acceptCase = values["accept-case"], assignCase = values["assign-case"];
  assert.ok(assignCase === undefined || ["completed", "waiting"].includes(assignCase));
  const acceptOnly = Boolean(values["accept-only"]);
  assert.ok(!acceptOnly || (!values["first-step"] && !values["verify-only"]), "Select only one bounded live stage.");
  assert.ok(acceptCase === undefined || ["passed", "failed", "active-backlog", "no-decision"].includes(acceptCase));
  for (const scenario of [planCase, implementCase]) assert.ok(scenario === undefined || ["no-dispatch", "wrong-key", "completed"].includes(scenario));
  assert.ok(verifyCase === undefined || ["no-review", "return-only", "review-only", "command-ok", "command-failed", "missing-paths", "completed",
    "revise", "blocked", "workflow-held", "stale-decision", "legacy-completed"].includes(verifyCase));
  assert.ok(scoutCase === undefined || ["waiting", "no-dispatch", "rejected-dispatch", "failed", "completed"].includes(scoutCase));
  assert.equal([values["prepare-only"], values["run-models"] || acceptOnly, scoutCase, assignCase, verifyCase, planCase, implementCase, acceptCase].filter(Boolean).length, 1, "Select exactly one rehearsal mode.");
  const selectedCase = [["assign", assignCase], ["plan", planCase], ["implement", implementCase], ["verify", verifyCase], ["accept", acceptCase]].find(([, scenario]) => scenario);
  const fixtureClient = acceptOnly ? "accept-prepare" : selectedCase?.join("-") ?? scoutCase;
  const suffix = acceptOnly ? (values["run-models"] ? undefined : "accept-only") : fixtureClient;
  const database = validateTestDatabase(env), url = new URL(database);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.pathname === "/stagekeeper_test_mixed_models" + (suffix ? "_" + suffix.replaceAll("-", "_") : ""),
    "Use a fresh migrated stagekeeper_test_mixed_models database on loopback.");
  return { database, scoutCase, assignCase, verifyCase, planCase, implementCase, acceptCase, acceptOnly, fixtureClient, verifyOnly: Boolean(values["verify-only"] || verifyCase), checkLogin: Boolean(values["check-api-login"]), firstStep: Boolean(values["first-step"]), bundle: realpathSync.native(values.bundle), live: Boolean(values["run-models"]) };
}

function emptyClientHome(home) {
  const profile = path.join(home, ".codex");
  const roaming = path.join(home, "AppData", "Roaming"), local = path.join(home, "AppData", "Local");
  for (const target of [roaming, local, profile]) mkdirSync(target, { recursive: true });
  writeFileSync(path.join(profile, "config.toml"), 'cli_auth_credentials_store = "file"\nforced_login_method = "api"\nopenai_base_url = "http://127.0.0.1:9/v1"\n');
  return { profile, env: { HOME: home, USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: local, XDG_CONFIG_HOME: home } };
}

async function rehearse() {
  const options = parseMixedOptions(process.argv.slice(2), process.env);
  const directory = mkdtempSync(path.join(realpathSync.native(tmpdir()), "stagekeeper-mixed-e2e-"));
  const db = work => withPrisma(work, options.database);
  let stage = "setup", server, session, fixture;
  const deadline = Date.now() + limit;
  const callerEnv = { ...childEnvironment(), STAGEKEEPER_MODEL_ROUTING: "on", NEXT_TELEMETRY_DISABLED: "1" };
  const baseEnv = { ...callerEnv };
  const loginHome = process.env.CODEX_HOME;
  let codexHome = loginHome;
  let emptyProfile;
  if (!options.live || options.acceptOnly) {
    const empty = emptyClientHome(path.join(directory, "empty-home"));
    emptyProfile = empty.profile;
    if (!options.checkLogin) codexHome = emptyProfile;
    Object.assign(baseEnv, empty.env);
  }
  let modelPath, acceptanceClient;
  if (options.fixtureClient) {
    const bin = path.join(directory, "fixture-bin");
    installFixtureClient(bin, options.fixtureClient);
    const mixedClients = options.verifyCase || options.implementCase || options.acceptCase || options.acceptOnly;
    if (mixedClients) installFixtureVerifier(bin);
    const pathKey = Object.keys(baseEnv).find(key => key.toUpperCase() === "PATH");
    const names = process.platform === "win32" ? ["codex.exe", "codex.cmd"] : ["codex"];
    if (mixedClients) names.push(...(process.platform === "win32" ? ["claude.exe", "claude.cmd"] : ["claude"]));
    const directories = baseEnv[pathKey].split(path.delimiter).filter(dir => path.isAbsolute(dir) && !names.some(name => existsSync(path.join(dir, name))));
    modelPath = { [pathKey]: [bin, ...directories].join(path.delimiter) };
    if (options.acceptOnly) {
      baseEnv[pathKey] = modelPath[pathKey];
      if (options.live) {
        assert.ok(loginHome && path.isAbsolute(loginHome), "The isolated CI Codex login profile is required for final acceptance.");
        acceptanceClient = { env: callerEnv, profile: loginHome };
      } else {
        const finalBin = path.join(directory, "accept-only-bin");
        installFixtureClient(finalBin, "accept-final");
        const finalHome = emptyClientHome(path.join(directory, "accept-only-home"));
        acceptanceClient = { env: { ...baseEnv, ...finalHome.env, [pathKey]: [finalBin, ...directories].join(path.delimiter) }, profile: finalHome.profile };
      }
    } else baseEnv[pathKey] = bin + path.delimiter + baseEnv[pathKey];
  }
  const claudeToken = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  const emit = (event, details = {}) => console.log(JSON.stringify({ event, ...details }));
  const helper = async (task, args, { cleanup = false, useClaude = false, finalClient = false, profile = finalClient ? acceptanceClient.profile : codexHome } = {}) => {
    stage = task;
    const command = nativeBundleCommand(options.bundle, task, [...args, "--root", fixture.root]);
    const env = { ...(finalClient ? acceptanceClient.env : baseEnv), ...(task === "managed-step" && !finalClient ? modelPath : {}), HARNESS_SERVER: server.origin, HARNESS_TOKEN: fixture.token };
    const needsCodexProfile = task === "managed-step" || (["init", "models"].includes(task) && args.includes("codex"));
    if (needsCodexProfile && profile) env.CODEX_HOME = profile;
    if (options.live && !options.acceptOnly && useClaude && claudeToken) env.CLAUDE_CODE_OAUTH_TOKEN = claudeToken;
    if (Date.now() >= deadline && !cleanup) throw Error("rehearsal-deadline");
    const timeout = cleanup ? 30000 : Math.min(task === "managed-step" ? 25 * 60000 : 120000, deadline - Date.now());
    const output = await execute(command.file, command.args, { cwd: fixture.root, env, windowsHide: true, timeout, maxBuffer: 1024 * 1024 });
    return task === "managed-step" ? output : output.stdout;
  };
  const last = text => JSON.parse(text.trim().split(/\r?\n/).at(-1));
  let primaryFailure = false;
  try {
    assert.equal(process.env.STAGEKEEPER_MODEL_ROUTING, "on");
    const livePreparation = options.live && !options.acceptOnly;
    if (livePreparation) assert.ok(claudeToken, "Claude CI authentication is required.");
    await db(async client => {
      assert.equal(await client.user.count(), 0);
      assert.equal(await client.project.count(), 0);
      assert.equal(await client.templateRelease.count(), 0);
      fixture = await createMixedFixture(client, directory);
    });
    server = await startSmokeServer({ databaseUrl: options.database, log: path.join(directory, "server.log"), env: baseEnv });
    if (livePreparation || options.checkLogin) {
      assert.ok(codexHome && path.isAbsolute(codexHome), "The CI login profile must be explicit.");
      const args = ["--client", "codex", "--check-api-login"];
      if (options.checkLogin) {
        await assert.rejects(helper("models", args, { profile: emptyProfile }), error =>
          error.code === 1 && /(?:^|\n)codex-api-login-required\s*$/u.test(error.stderr));
        emit("codex-account", { profile: "empty", accountType: null, modelTurns: 0 });
      }
      const checked = last(await helper("models", args));
      assert.deepEqual(checked, { event: "codex-login-checked", accountType: "apiKey" });
      emit("codex-account", { profile: "ci-login", accountType: checked.accountType, modelTurns: 0 });
    }
    for (const client of ["codex", "claude"]) await helper("init", ["--client", client]);
    const host = runnerHost();
    if (livePreparation) {
      for (const client of ["codex", "claude"]) await helper("models", ["--client", client], { useClaude: client === "claude" });
    } else {
      for (const [client, models] of [["codex", [codexModel]], ["claude", [claudeAlias, "fixture-opus"]]]) {
        const data = { projectId: fixture.projectId, host, client, models, aliases: client === "claude" ? { opus: "fixture-opus" } : {} };
        await db(conn => conn.modelCatalog.upsert({ where: { projectId_host_client: { projectId: fixture.projectId, host, client } }, create: data, update: data }));
      }
    }
    const catalog = await db(client => client.modelCatalog.findUniqueOrThrow({ where: { projectId_host_client: { projectId: fixture.projectId, host, client: "claude" } } }));
    const claude = catalog.aliases?.[claudeAlias];
    assert.ok(typeof claude === "string" && catalog.models.includes(claude));
    if (["passed", "failed"].includes(options.acceptCase)) seedAcceptanceNotes(fixture.root, key);
    git(fixture.root, ["add", "-A"]); git(fixture.root, ["commit", "-qm", "Install the two fixture clients"]);
    const startSession = async () => {
      session = last(await helper("session", ["--start", "--client", "codex", "--commit", "yes", "--propose", "yes"])).session;
      assert.match(session, /^[0-9a-f-]{36}$/);
    };
    let acceptanceRequested = false;
    const runStep = async (activeRun, itemKey, index, onWait) => {
      const finalClient = options.acceptOnly && activeRun.node === "accept";
      if (finalClient) {
        assert.equal(itemKey, key);
        assert.equal(acceptanceRequested, false, "Final acceptance already requested.");
        acceptanceRequested = true;
      }
      const summary = await observeManagedStep(() => helper("managed-step", ["--client", "codex", "--session", session, ...(itemKey ? ["--key", itemKey] : [])], { useClaude: activeRun.node === "verify", finalClient }),
        () => db(conn => conn.modelAttempt.findMany({ where: { projectId: fixture.projectId, runId: activeRun.id, entryId: activeRun.entryId },
          select: { actor: true, client: true, requestedModel: true, observedModel: true, state: true }, orderBy: { createdAt: "asc" }, take: 32 })), codexModel, onWait);
      const result = { ...summary, slot: activeRun.node, index, ...(options.acceptOnly && { clientSource: finalClient && options.live ? "live" : "fixture" }) };
      emit("managed-step-result", result);
      return result;
    };
    const readBoard = () => db(conn => conn.boardItem.findFirstOrThrow({ where: { projectId: fixture.projectId }, include: { run: true, backlogItem: true } }));
    if (options.planCase) {
      stage = "prepare-plan";
      await db(conn => startPlanningFixture(conn, fixture, key));
      const board = await readBoard();
      assert.equal(board.run.node, "plan");
      assert.equal(board.backlogItem.key, key);
      const head = git(fixture.root, ["rev-parse", "HEAD"]);
      await startSession();
      const summary = await runStep(board.run, key, 1);
      stage = "plan-result";
      const evidence = await db(conn => checkDeveloperFixtureResult(conn, fixture, board, summary, options.planCase, head));
      emit("plan-fixture-checked", { ...evidence, scenario: options.planCase, externalModelCalls: 0 });
      return;
    }
    const implementationScenario = options.implementCase ?? ((options.acceptCase || options.acceptOnly) && "completed");
    const heldWorkflow = options.verifyCase === "workflow-held";
    if ((options.verifyOnly && !heldWorkflow) || implementationScenario) {
      stage = "prepare-submitted-plan";
      const planCommit = await db(client => submitVerifyFixturePlan(client, fixture, key));
      const board = await readBoard();
      assert.equal(board.backlogItem.key, key);
      assert.equal(board.planCommit, planCommit);
      assert.equal(board.run.node, "verify");
      assert.equal(board.status, "in_review");
      assert.equal(await db(client => client.modelAttempt.count({ where: { projectId: fixture.projectId } })), 0);
      emit("verify-ready", { key, planCommit, ownerModel: codexModel, verifierModel: claude });
      await startSession();
      const summary = await runStep(board.run, key, 1);
      stage = "verify-result";
      const verifyScenario = implementationScenario ? "completed" : options.verifyCase;
      const evidence = await db(conn => checkVerifyFixtureResult(conn, fixture, board, summary, verifyScenario, planCommit, claude));
      if (implementationScenario) {
        const reviewedBoard = await readBoard();
        assert.equal(reviewedBoard.run.node, "before-implement");
        const gate = await runStep(reviewedBoard.run, key, 2);
        assert.equal(gate.outcome, "waiting");
        assert.equal(gate.reason, "owner-approval");
        assert.equal(gate.turn, "not-requested");
        assert.deepEqual(gate.attempts, []);
        stage = "fixture-owner-approval";
        await db(conn => approveFixtureImplementation(conn, fixture, reviewedBoard, claude));
        const implementing = await readBoard();
        assert.equal(implementing.run.node, "implement");
        assert.equal(implementing.planCommit, planCommit);
        const implementation = await runStep(implementing.run, key, 3);
        stage = "implement-result";
        const checked = await db(conn => checkDeveloperFixtureResult(conn, fixture, implementing, implementation, implementationScenario, planCommit));
        if (options.acceptOnly) {
          stage = "accept-only-preflight";
          const login = last(await helper("models", ["--client", "codex", "--check-api-login"], { finalClient: true }));
          assert.deepEqual(login, { event: "codex-login-checked", accountType: "apiKey" });
          const catalog = last(await helper("models", ["--client", "codex"], { finalClient: true }));
          assert.ok(catalog.models.includes(codexModel), "Terra is unavailable in the acceptance client.");
          emit("accept-only-ready", { key, planCommit, implementationCommit: checked.implementationCommit, model: codexModel, preparationModelCalls: 0 });
          stage = "accept-only-result";
          const receipt = await rehearseAcceptanceCase({ fixture, db, readBoard, runStep, key, implementationCommit: checked.implementationCommit,
            scenario: "isolated", observe: evidence => emit("accept-only-result", evidence) });
          assert.ok(acceptanceRequested);
          emit("accept-only-completed", { ...receipt, model: codexModel, live: options.live, ...(!options.live && { externalModelCalls: 0 }) });
        } else if (options.acceptCase) {
          stage = "acceptance";
          const acceptance = await rehearseAcceptanceCase({ fixture, db, readBoard, runStep, key, implementationCommit: checked.implementationCommit, scenario: options.acceptCase });
          emit("accept-fixture-checked", { ...acceptance, scenario: options.acceptCase, externalModelCalls: 0 });
        } else emit("implement-fixture-checked", { ...checked, scenario: options.implementCase, externalModelCalls: 0 });
      } else if (options.live) emit("verify-only-completed", { ...evidence, codex: codexModel, claude });
      else emit("verify-fixture-checked", { ...evidence, scenario: options.verifyCase, externalModelCalls: 0 });
      return;
    }
    stage = "workflow-start";
    const recipient = mixedHoldRecipient(process.env.MIXED_HOLD_PUBLIC_KEY);
    if (heldWorkflow) await db(client => submitVerifyFixturePlan(client, fixture, key));
    else {
      await db(client => startMixedFixture(client, fixture));
      const target = await db(client => client.pipelineWorkRun.findFirstOrThrow({ where: { projectId: fixture.projectId, closedAt: null } }));
      assert.equal(target.node, "feature-scout");
      if (!options.live && !options.scoutCase && !options.assignCase) {
        assert.equal(await db(client => client.modelAttempt.count({ where: { projectId: fixture.projectId } })), 0);
        emit("prepared", { codex: codexModel, verifier: claudeAlias, first: target.node, modelTurns: 0 }); return;
      }
    }
    await startSession();
    if (options.scoutCase === "waiting") await db(conn => conn.modelCatalog.deleteMany({ where: { projectId: fixture.projectId, host, client: "codex" } }));
    let previous;
    for (let i = 0; i <= maxSteps; i++) {
      stage = "read-entry";
      const board = await db(client => client.boardItem.findFirst({ where: { projectId: fixture.projectId, discardedAt: null }, include: { run: true, backlogItem: true } }));
      if (board) assert.equal(board.backlogItem.key, key);
      if (board?.status === "on_hold") {
        stage = "item-held";
        emit("item-held", mixedItemHold(board, previous, recipient));
        throw Error(stage);
      }
      if (previous) {
        stage = "managed-step";
        assert.ok(["completed", "paused"].includes(previous.outcome), "Managed step did not advance.");
        previous = undefined;
      }
      if (board?.run?.closedAt && board.acceptedAt) {
        stage = "verify";
        const verified = await verifyMixedWorkflow({ root: fixture.root, key, codex: codexModel, claude, database: options.database });
        const impl = await db(client => client.report.findFirstOrThrow({ where: { boardItemId: board.id, actor: board.agent } }));
        for (const file of ["message.mjs", "test/message.test.mjs"]) git(fixture.root, ["cat-file", "-e", impl.commit + ":" + file]);
        assert.equal(git(fixture.root, ["status", "--porcelain"]), "");
        emit("accepted", { ...verified, planCommit: board.planCommit, implementationCommit: impl.commit, steps: i }); return;
      }
      if (i === maxSteps) break;
      if (board?.run?.node === "before-implement") {
        stage = "fixture-owner-approval";
        await db(conn => approveFixtureImplementation(conn, fixture, board, claude));
        emit("fixture-owner-approved", { key, planCommit: board.planCommit }); continue;
      }
      const activeRun = board?.run ?? await db(conn => conn.pipelineWorkRun.findFirstOrThrow({ where: { projectId: fixture.projectId, closedAt: null } }));
      let waitAdvice;
      const summary = await runStep(activeRun, board ? key : null, i + 1, reason => { waitAdvice = reason; });
      if (!board && activeRun.node === "assign-work" && ["paused", "waiting"].includes(summary.outcome)) {
        const work = await db(conn => conn.pipelineWorkRun.findUniqueOrThrow({ where: { id: activeRun.id } }));
        if (!work.assignedBoardItemId && work.entryId === activeRun.entryId && (work.waitReason || summary.outcome === "waiting")) {
          stage = "assignment-wait";
          emit("assignment-wait", mixedAssignmentWait(work, waitAdvice, recipient));
          throw Error(stage);
        }
      }
      if (options.assignCase === "completed" && activeRun.node === "assign-work" && summary.outcome === "completed") {
        const evidence = await db(conn => checkAssignmentFixtureResult(conn, fixture, activeRun, summary, key));
        emit("assignment-fixture-checked", { ...evidence, externalModelCalls: 0 });
        return;
      }
      if (options.scoutCase || options.firstStep) {
        assert.equal(activeRun.node, "feature-scout");
        const emptyDispatch = { received: 0, roleTurnRequests: 0, roleStarts: 0, firstStop: null };
        if (options.scoutCase === "no-dispatch" || options.scoutCase === "rejected-dispatch") {
          assert.equal(summary.outcome, "failed");
          assert.equal(summary.actor, "main-loop");
          assert.equal(summary.turn, "accepted");
          assert.deepEqual(summary.attempts.map(row => row.actor), ["main-loop"]);
          if (options.scoutCase === "no-dispatch") {
            assert.equal(summary.reason, "step-incomplete");
            assert.deepEqual(summary.dispatch, emptyDispatch);
          } else {
            assert.equal(summary.reason, "dispatch-refused");
            assert.deepEqual(summary.dispatch, { ...emptyDispatch, received: 1,
              firstStop: { stage: "role-selection", reason: "invalid-role-briefing" } });
          }
          assert.equal(await db(conn => conn.backlogItem.count({ where: { projectId: fixture.projectId } })), 0);
          assert.equal((await db(conn => conn.pipelineWorkRun.findUniqueOrThrow({ where: { id: activeRun.id } }))).entryId, activeRun.entryId);
          return;
        }
        assert.equal(summary.outcome, options.scoutCase ?? "completed");
        if (options.scoutCase === "waiting") {
          assert.equal(summary.reason, "model-catalog");
          assert.equal(summary.turn, "not-requested");
          assert.deepEqual(summary.attempts, []);
          assert.deepEqual(summary.dispatch, emptyDispatch);
        } else {
          assert.equal(summary.turn, "accepted");
          if (options.scoutCase) assert.deepEqual(summary.dispatch, { received: 1, roleTurnRequests: 1, roleStarts: 1, firstStop: null });
          const scout = summary.attempts.find(row => row.actor === "feature-scout");
          assert.equal(scout?.observedModel, codexModel);
          if (options.scoutCase === "failed") {
            assert.equal(scout.state, "failed");
            assert.equal(summary.actor, "feature-scout");
            assert.equal(summary.providerCode, "httpConnectionFailed");
            assert.equal(summary.httpStatus, 429);
            assert.equal(summary.reason, "turn-failed");
          } else {
            assert.equal(scout.state, "done");
            assert.equal(await db(conn => conn.backlogItem.count({ where: { projectId: fixture.projectId } })), 1);
            assert.equal((await db(conn => conn.pipelineWorkRun.findUniqueOrThrow({ where: { id: activeRun.id } }))).node, "assign-work");
          }
        }
        return;
      }
      previous = summary;
    }
    throw Error("step-limit");
  } catch {
    primaryFailure = true;
    throw Error("Mixed model rehearsal failed at " + stage + ".");
  } finally {
    await finishRehearsal({
      release: async () => {
        if (!session) return;
        await helper("session", ["--stop", "--session", session], { cleanup: true });
        const result = last(await helper("session", ["--release", "--session", session], { cleanup: true }));
        assert.equal(result.event, "released");
      },
      stop: () => server?.stop(),
      remove: () => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }),
      record: emit,
    }, primaryFailure);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  rehearse().catch(error => { console.error(error.message); process.exitCode = 1; });
}
