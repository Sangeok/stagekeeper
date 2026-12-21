import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { withPrisma } from "../../lib/prisma.ts";
import { fixtureBranch, prepareFixture, requireFact, snapshot, validateRequest, verifyBaseline, verifyLedger } from "./fixture.mjs";
import { liveReportDriver } from "./live-driver.mjs";
import { residentSession } from "./resident.mjs";
import { submitScriptedReport } from "./report-driver.mjs";

async function installedRuntime(packageRoot) {
  const modules = [
    "bin/harness-codex.mjs", "runtime/codex-thread.mjs", "runtime/commit-handoff.mjs", "runtime/file-ownership.mjs",
    "runtime/local-session.mjs", "runtime/mcp-client.mjs", "runtime/qa-handoff-recovery.mjs", "runtime/resident-commit.mjs",
    "runtime/role-files.mjs", "runtime/runner-client.mjs", "runtime/verifier-dispatch.mjs",
  ];
  const loaded = await Promise.all(modules.map(name => import(pathToFileURL(path.join(packageRoot, name)).href)));
  return Object.assign({}, ...loaded);
}

async function recover(installed, input, files, owner, fixture, live, signal, diagnostics) {
  const controller = installed.createQaHandoffRecovery();
  const events = [];
  let deferred = false;
  let followUp = false;
  let dispatched = 0;
  let finished = false;
  let driverCleanupError;
  const record = event => {
    if (event.event === "qa-handoff-recovery") events.push([event.stage, event.reason]);
    diagnostics.recordRecovery(event);
  };
  const dispatchFreshRole = async (roleInput, roleFiles, session, dispatch, operations) => {
    dispatched++;
    requireFact(followUp && dispatched === 1 && dispatch.agent === "qa-verifier" && dispatch.commitHandoff?.path === fixture.committed.path,
      "QA rehearsal attempted an unexpected role dispatch");
    const roleOperations = diagnostics.wrapRole(operations);
    let result;
    if (live) {
      result = await live.dispatch(roleInput, roleFiles, session, dispatch, roleOperations);
    } else {
      try { result = await submitScriptedReport(installed, roleInput, roleFiles, session, dispatch, roleOperations, fixture); }
      catch (error) {
        if (error.cleanupFailed) driverCleanupError = error;
        throw error;
      }
    }
    finished = result.done === true && result.receipt?.agentRunId === fixture.receipt.agentRunId
      && isDeepStrictEqual(result.receipt.entry, fixture.binding.entry);
    return result;
  };
  const now = () => performance.now();
  const initial = new AbortController();
  const initialDeadline = now() + 107000;
  const io = {
    input, files, session: owner.session, branch: fixtureBranch, now, record,
    guard: owner.guard, callTool: installed.callTool, dispatchFreshRole, verifierTarget: installed.verifierTarget,
  };
  try {
    try {
      await controller.begin(fixture, {
        ...io, signal: AbortSignal.any([signal, initial.signal]), remaining: () => Math.max(0, initialDeadline - now()),
        defer(request) {
          if (deferred || request?.reconcile || dispatched || signal.aborted) return false;
          deferred = true;
          initial.abort();
          return true;
        },
      });
      throw new Error("QA recovery skipped the initial budget deferral");
    } catch (error) {
      if (error.reason !== "deferred") throw error;
    }
    requireFact(deferred && controller.pending() && dispatched === 0, "QA recovery deferral was not confirmed");
    await owner.assertSettled();
    followUp = true;
    const deadline = now() + 240000;
    await controller.resume({
      ...io, signal: AbortSignal.any([signal, AbortSignal.timeout(240000)]), remaining: () => Math.max(0, deadline - now()), defer: () => false,
    });
    requireFact(finished && dispatched === 1 && !controller.pending()
      && isDeepStrictEqual(events, [["deferred", "report"], ["complete", "closed"]]), "QA recovery completion was not confirmed");
    await owner.assertSettled();
    return Number(Boolean(live));
  } finally {
    controller.cancel();
    if (driverCleanupError) throw driverCleanupError;
  }
}

export async function runQaHandoff(context, diagnostics) {
  validateRequest(context);
  const { repo, work, packageRoot, databaseUrl, projectId, key, server, token, verdict, models, signal } = context;
  requireFact(realpathSync.native(repo) === repo && realpathSync.native(work) === work && realpathSync.native(packageRoot) !== repo,
    "QA rehearsal requires isolated real paths");
  const installed = await installedRuntime(packageRoot);
  const location = installed.gitRoot(repo);
  const git = (...args) => installed.residentGit(repo, args, { timeout: 10000 });
  requireFact(location.root === repo && location.directory === path.join(repo, ".git", "harness")
    && git("symbolic-ref", "--short", "HEAD") === fixtureBranch && git("status", "--porcelain=v1", "--untracked-files=all") === ""
    && !existsSync(path.join(repo, "harness.init.guard")), "QA rehearsal checkout is unavailable");
  const files = installed.stateFiles(location.directory);
  requireFact(installed.readState(files) === null && !existsSync(files.stop), "QA rehearsal checkout has a session");
  const input = installed.connectionInput(repo, { client: "codex", connection: { server, token } });
  requireFact(input.binding.tokenHash === installed.bindingTokenHash(token, {}) && input.server === server && input.config.workspaces.some(row => row.agent === "app-dev" && row.path === "."),
    "QA rehearsal connection does not identify its fixture");
  await installed.verifyTemplateSupport(input, signal);

  diagnostics.summary.stage = "fixture";
  return withPrisma(async db => {
    const live = models ? liveReportDriver(installed) : null;
    const owner = residentSession(installed, input, files, signal);
    const call = async (name, args) => {
      try { return await installed.callTool(input, name, args, signal); }
      catch (error) { throw new Error(`QA rehearsal MCP ${name} failed`, { cause: error }); }
    };
    let checkedFixture;
    try {
      const identity = await call("project_get", {});
      requireFact(identity.available === true && identity.owner === "stagekeeper-e2e" && identity.slug === input.config.project.slug
        && identity.branch === input.config.project.branch, "QA rehearsal project identity differs");
      const fixture = await prepareFixture(db, context, input, installed, call);
      verifyBaseline(fixture);
      checkedFixture = fixture;
      await owner.start(location.directory);
      diagnostics.summary.stage = "recovery";
      const modelTurns = await recover(installed, input, files, owner, fixture, live, signal, diagnostics);
      diagnostics.summary.stage = "verification";
      signal.throwIfAborted();
      const advice = await call("pipeline_next", { key });
      const query = { entry: fixture.binding.entry, agentRunId: fixture.receipt.agentRunId };
      const outcome = await call("board_get", { key, qaSubmission: query });
      requireFact(outcome.qaSubmission?.state === "closed", "QA handoff closure could not be read back");
      verifyLedger(fixture, await snapshot(db, context, fixture.board.id), advice);
      requireFact(git("rev-parse", "HEAD") === fixture.committed.commit && git("status", "--porcelain=v1", "--untracked-files=all") === "",
        "QA report role changed committed work");
      diagnostics.summary.stage = "confirmed";
      return { synthetic: true, driver: models ? "model" : "scripted", verdict, modelTurns, reports: 1, reportEvents: 1,
        acceptedTerminals: 1, sameRun: true, sameEntry: true, matchesEvidence: true, distinctCommits: true, closed: true,
        extraRuns: 0, usageDelta: 0, accepted: false, auditRuns: 0, next: verdict === "pass" ? "accept" : "wait/qa", children: 0, sessionReleased: true };
    } finally {
      const cleanup = await Promise.allSettled([
        owner.close(db, projectId),
        Promise.resolve().then(() => live?.cleanup()),
      ]);
      if (checkedFixture) {
        try { await diagnostics.captureLedger(db, context, checkedFixture); }
        catch { }
      }
      const failed = cleanup.filter(result => result.status === "rejected");
      if (failed.length) throw Object.assign(new AggregateError(failed.map(result => result.reason), "QA rehearsal cleanup was not confirmed"), { cleanupFailed: true });
    }
  }, databaseUrl);
}
