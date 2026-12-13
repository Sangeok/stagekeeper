import { limitedResult } from "../lib/execution/runner-contract.mjs";
import { hasWork, workSignature } from "./execution/watch.mjs";

export const INTERVAL_MS = 60_000;
export const BRANCH_CHECK_MS = 2_000;
export const REPORT_SOON_MS = 1_000;
export const RUN_LIMIT_MS = 2 * 60 * 60_000;
export const FAILURE_LIMIT = 3;
export const REQUEST_FAILURE_LIMIT = 5;
export const RUN_LOG_KEEP = 50;
export const APPROVAL_SERVER_RULE = "mcp__harness_owner";
const FILES_SHOWN = 3;
const RESULT_MAX = 150;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const LIMIT_MARGIN_MS = MINUTE_MS;
const LIMIT_FALLBACK_MS = 30 * MINUTE_MS;
const LIMIT_HORIZON_MS = 8 * DAY_MS;

export const NOTICES = Object.freeze({
  waitDirty: { title: "Runner waiting on {branch}", body: "Uncommitted changes: {files}. Commit or stash them, and it continues." },
  waitInterrupted: { title: "Runner waiting on {branch}", body: "The last run stopped partway and left changes in {files}. Check them, then commit or stash them, and it continues." },
  waitBranch: { title: "Runner waiting on {branch}", body: "This checkout is on {current}. Switch back to {branch}, and it continues." },
  branchEnded: { title: "Runner ended a run", body: "The checkout switched to {current} during a run, so the runner ended that run. Switch back to {branch}, and it continues." },
  pausedFinished: { title: "Runner paused", body: "The run in progress finished. You can edit {branch} now. Nothing new starts until you choose Resume." },
  limited: { title: "Runner waiting for Claude", body: "Claude's usage limit was reached. The runner continues after {time}." },
  stuck: { title: "Runner stopped", body: "The same steps came back three times without progress. Check its run log with /harness:background status, then start it again." },
  error: { title: "Runner stopped", body: "It hit an error. Check its run log with /harness:background status, then start it again." },
  plan: { title: "Runner stopped", body: "The background runner needs Pro." },
  replaced: { title: "Runner stopped", body: "Another runner took over this project. This one stops." },
  missing: { title: "Runner stopped", body: "The server stopped taking runner signals, so the runner stopped. Start it again when the server is back." },
  startRefused: { title: "Runner did not start", body: "{reason}" },
});

export function fillNotice(kind, values = {}) {
  const fill = text => text.replace(/\{(\w+)\}/g, (match, key) => (Object.hasOwn(values, key) ? String(values[key]) : match));
  return { kind, title: fill(NOTICES[kind].title), body: fill(NOTICES[kind].body) };
}

export function noticeTime(at, now) {
  const date = new Date(at);
  const two = value => String(value).padStart(2, "0");
  const clock = `${two(date.getHours())}:${two(date.getMinutes())}`;
  return at - now > DAY_MS ? `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${clock}` : clock;
}

export function porcelainPaths(output) {
  const fields = output.split("\0");
  const paths = [];
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i];
    if (entry.length < 4) continue;
    paths.push(entry.slice(3));
    if (/[RC]/.test(entry.slice(0, 2))) i++;
  }
  return paths;
}

export function fileList(paths) {
  const shown = paths.slice(0, FILES_SHOWN).join(", ");
  return paths.length > FILES_SHOWN ? `${shown} and ${paths.length - FILES_SHOWN} more` : shown;
}

export { quoteWindowsArgument } from "./windows/arguments.mjs";

export function pushBlockedEnv(env) {
  const out = { ...env };
  const current = Number(env.GIT_CONFIG_COUNT);
  const index = Number.isInteger(current) && current >= 0 && String(current) === String(env.GIT_CONFIG_COUNT ?? "").trim() ? current : 0;
  out.GIT_CONFIG_COUNT = String(index + 1);
  out[`GIT_CONFIG_KEY_${index}`] = "url.stagekeeper-push-blocked://.pushInsteadOf";
  out[`GIT_CONFIG_VALUE_${index}`] = "";
  return out;
}

export function delegatedEnvironment(env, credential, bindingTokenHash) {
  const out = { ...env, HARNESS_TOKEN: credential.token, HARNESS_BINDING_TOKEN_HASH: bindingTokenHash };
  delete out.HARNESS_OWNER_TOKEN;
  return out;
}

export function runArguments({ session, permission, settings }) {
  return ["-p", `/harness:watch --once --session ${session}`,
    "--permission-mode", permission === "auto" ? "auto" : "acceptEdits",
    "--settings", settings,
    "--disallowedTools", "Bash(git push:*)", "PowerShell(git push*)", APPROVAL_SERVER_RULE, "ScheduleWakeup", "CronCreate",
    "--output-format", "stream-json", "--verbose"];
}

export function backgroundSettings(config) {
  const commands = ["git status", "git diff", "git log", "git show", "git add", "git commit", "git rev-parse"];
  const allow = ["mcp__harness"];
  for (const command of commands) allow.push(`Bash(${command})`, `Bash(${command} *)`, `PowerShell(${command})`, `PowerShell(${command} *)`);
  for (const workspace of config.workspaces ?? []) for (const command of workspace.verify ?? []) allow.push(`Bash(${command})`, `PowerShell(${command})`);
  allow.push("PowerShell(powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File *harness.ps1* *)",
    "Bash(powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File *harness.ps1* *)");
  return { permissions: { allow: [...new Set(allow)], deny: ["Bash(git push:*)", "PowerShell(git push*)", APPROVAL_SERVER_RULE] } };
}

const CUT_OFF_LINE = "error: Claude stopped background work before it finished";
const mainLoopTask = message => message.owned_by_subagent !== true && !message.parent_task_id;
const taskStopped = message => (message.subtype === "task_notification" && message.status === "stopped")
  || (message.subtype === "task_updated" && message.patch?.status === "killed");

function readBackgroundTask(message, run) {
  if (message.type === "assistant" && !message.parent_tool_use_id) { if (run.cutOff) run.cutOff = false; return; }
  if (message.type !== "system" || typeof message.task_id !== "string") return;
  if (message.subtype === "task_started" && message.is_backgrounded === true && mainLoopTask(message)) (run.backgroundTasks ??= []).push(message.task_id);
  else if (taskStopped(message) && run.backgroundTasks?.includes(message.task_id)) run.cutOff = true;
}

export function readStreamLine(line, run) {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message && typeof message === "object") readBackgroundTask(message, run);
  if (message?.type === "system" && message.subtype === "init" && typeof message.permissionMode === "string") run.permissionMode = message.permissionMode;
  if (message?.type === "rate_limit_event" && message.rate_limit_info?.status === "rejected") {
    const info = message.rate_limit_info;
    run.limitReset = { resetsAt: Number.isFinite(info.resetsAt) ? info.resetsAt : null, type: typeof info.rateLimitType === "string" ? info.rateLimitType : null };
  }
  if (message?.type === "result" && message.api_error_status === 429) run.limited = true;
  if (message?.type === "result") run.result = {
    subtype: typeof message.subtype === "string" ? message.subtype : null,
    isError: message.is_error === true,
    turns: Number.isInteger(message.num_turns) ? message.num_turns : null,
    terminal: typeof message.terminal_reason === "string" ? message.terminal_reason : null,
    denials: Array.isArray(message.permission_denials) ? message.permission_denials.length : 0,
  };
}

function limitResumeAt(resetsAt, now) {
  const reset = Number.isFinite(resetsAt) ? resetsAt * 1000 : null;
  const target = reset !== null && reset > now && reset - now <= LIMIT_HORIZON_MS ? reset + LIMIT_MARGIN_MS : now + LIMIT_FALLBACK_MS;
  return Math.ceil(target / MINUTE_MS) * MINUTE_MS;
}

export function classifyRun(end, now = Date.now()) {
  if (end.limited === true) {
    const resumeAt = limitResumeAt(end.limitReset?.resetsAt, now);
    return { outcome: "limited", line: limitedResult(new Date(resumeAt)), resumeAt, resumeIn: resumeAt - now };
  }
  if (end.endedFor === "branch") return { outcome: "branch", line: "ended: the branch changed" };
  if (end.endedFor === "timeout") return { outcome: "timeout", line: "ended: time limit" };
  if (end.endedFor === "stop") return { outcome: "error", line: "ended: runner stopping" };
  if (end.cutOff === true) return { outcome: "error", line: CUT_OFF_LINE };
  const result = end.result;
  if (result && !result.isError && result.subtype === "success") {
    return { outcome: "success", line: `done: ${result.turns ?? "?"} turns, ${result.denials} denied`.slice(0, RESULT_MAX) };
  }
  if (result) return { outcome: "error", line: `error: ${result.subtype ?? "unknown"}${result.terminal ? ` (${result.terminal})` : ""}`.slice(0, RESULT_MAX) };
  return { outcome: "error", line: end.exitCode === 0 ? "error: no result" : `error: exit ${end.exitCode}` };
}

export class ResidentRunUnsettled extends Error {
  constructor(cause) {
    super("Resident run termination was not confirmed.", { cause });
    this.code = "resident-run-unsettled";
  }
}

export async function runResident(context, deps) {
  try { return await pollResident(context, deps); }
  finally { deps.execution?.cancelQaRecovery?.(); }
}

async function pollResident(context, deps) {
  const { branch, interval = INTERVAL_MS, branchCheck = BRANCH_CHECK_MS, runLimit = RUN_LIMIT_MS } = context;
  const execution = deps.execution;
  if (!execution || typeof execution.start !== "function" || typeof execution.classify !== "function"
    || !["drain", "interrupt"].includes(execution.stopMode)) throw new Error("Resident execution adapter required");
  const interruptOnStop = () => execution.stopMode === "interrupt";
  const status = { state: "idle", waitReason: null, waitFiles: [], interrupted: null, lastResult: null, lastLog: null, limitedUntil: null, failures: 0 };
  let wait = null;
  let limit = null, limitNoticed = false;
  let failures = 0, transient = 0, requestFailures = 0, startFailures = 0;
  let generation = 0;
  let failureKinds = [];
  const save = () => deps.save({ ...status, failures });

  const verdict = result => {
    if (result.kind === "ok") return { paused: result.paused, stop: result.stop === "plan" ? "plan" : null, next: Number.isFinite(result.nextBeatMs) ? result.nextBeatMs : null };
    if (result.kind === "replaced") return { paused: false, stop: "replaced" };
    if (result.kind === "missing") return { paused: false, stop: "missing" };
    if (result.kind === "plan") return { paused: false, stop: "plan" };
    if (result.kind === "transient") return { paused: false, stop: null, transient: true };
    return { paused: false, stop: "error" };
  };
  const waitNotice = (reason, tree) => {
    if (reason === "branch") return fillNotice("waitBranch", { branch, current: tree.current });
    return fillNotice(status.interrupted ? "waitInterrupted" : "waitDirty", { branch, files: fileList(tree.dirty) });
  };
  const branchMoved = () => {
    try { return deps.branch() !== branch; }
    catch (error) { deps.log(`branch check failed: ${error?.message ?? error}`); return false; }
  };
  const localStop = async () => {
    const life = await deps.lifecycle();
    return life === "active" ? null : life === "stopping" ? "owner" : "replaced";
  };
  const interruptReason = () => interruptOnStop() ? localStop() : null;
  const sleepActive = async ms => {
    for (let left = ms; left > 0; left -= 1000) {
      if (await deps.lifecycle() !== "active") return;
      await deps.sleep(Math.min(1000, left));
    }
  };

  const awaitRun = async (target, qaRecovery = false) => {
    let run;
    try {
      run = execution.start({ generation: ++generation, ...(target ? { target } : {}), ...(qaRecovery ? { qaRecovery } : {}) });
      if (!run || typeof run.end !== "function" || typeof run.done?.then !== "function") throw new Error("Invalid resident run handle");
    } catch (error) { throw new ResidentRunUnsettled(error); }
    let endedFor = null, stopAfter = null, pausedDuringRun = false, finished = false, signalFailures = 0;
    const done = run.done.then(end => { finished = true; return end; }, error => { finished = true; throw new ResidentRunUnsettled(error); });
    void done.catch(() => {});
    const endRun = async reason => {
      if (endedFor || finished) return;
      endedFor = reason;
      try { await run.end(reason); } catch (error) { throw new ResidentRunUnsettled(error); }
    };
    const started = deps.now();
    let beatAt = null, beatEvery = interval;
    try {
      while (!finished) {
        if (interruptOnStop()) stopAfter ??= await localStop();
        if ((!interruptOnStop() || !stopAfter) && (beatAt === null || deps.now() - beatAt >= beatEvery)) {
          beatAt = deps.now();
          const result = verdict(await deps.beat({ state: "working" }));
          beatEvery = result.next ?? interval;
          if (result.paused) pausedDuringRun = true;
          signalFailures = result.transient ? signalFailures + 1 : 0;
          if (!stopAfter) stopAfter = result.stop ?? (signalFailures >= REQUEST_FAILURE_LIMIT ? "error" : null);
        }
        stopAfter ??= await localStop();
        if (interruptOnStop() && stopAfter) await endRun("stop");
        else {
          if (branchMoved()) await endRun("branch");
          if (deps.now() - started >= runLimit) await endRun("timeout");
        }
        if (!finished) {
          const pause = new AbortController();
          try { await Promise.race([done, deps.sleep(Math.min(branchCheck, interval), pause.signal)]); }
          finally { pause.abort(); }
        }
      }
      const end = await done;
      if (interruptOnStop()) stopAfter ??= await localStop();
      return { end, endedFor, stopAfter, pausedDuringRun };
    } catch (error) {
      if (!finished && !endedFor) {
        try { void Promise.resolve(run.end("stop")).catch(() => {}); } catch {   }
      }
      throw error instanceof ResidentRunUnsettled ? error : new ResidentRunUnsettled(error);
    }
  };

  for (;;) {
    const qaRecovery = execution.hasQaRecovery?.() === true;
    const life = await deps.lifecycle();
    if (life !== "active") return life === "stopping" ? "owner" : "replaced";
    const beat = verdict(await deps.beat(wait ? { state: "waiting", waitReason: wait.reason } : { state: "idle" }));
    const stoppedAfterBeat = await interruptReason();
    if (stoppedAfterBeat) return stoppedAfterBeat;
    if (beat.stop) return beat.stop;
    if (qaRecovery) {
      const tree = deps.tree();
      if (beat.transient || beat.paused || !execution.hasQaRecovery() || tree.branch !== branch || tree.dirty.length > 0) {
        Object.assign(status, { state: "idle", lastResult: "QA report continuation needs attention." });
        save();
        return "error";
      }
      Object.assign(status, { state: "working" });
      save();
      const { end, endedFor, stopAfter } = await awaitRun(undefined, true);
      if (stopAfter) return stopAfter;
      const { outcome, line } = execution.classify({ ...end, endedFor: endedFor ?? end.endedFor });
      Object.assign(status, { state: "idle", lastResult: line, lastLog: end.log });
      if (outcome !== "qa-settled") { save(); return "error"; }
      failures = 0; failureKinds = [];
      save();
      const settled = verdict(await deps.beat({ state: "idle", lastResult: line, ...(end.log ? { lastLog: end.log } : {}) }));
      const stoppedAfterReport = await interruptReason();
      if (stoppedAfterReport || settled.stop) return stoppedAfterReport ?? settled.stop;
      continue;
    }
    if (beat.transient) {
      if (++transient >= REQUEST_FAILURE_LIMIT) return "error";
      await sleepActive(interval);
      continue;
    }
    transient = 0;
    const pauseFor = beat.next ?? interval;
    if (beat.paused) { await sleepActive(pauseFor); continue; }
    if (limit !== null) {
      const left = limit - deps.now();
      if (left > 0) { await sleepActive(Math.min(pauseFor, left)); continue; }
      limit = null;
      status.limitedUntil = null;
      save();
    }

    let work;
    try { work = await deps.overview(); requestFailures = 0; }
    catch (error) {
      deps.log(`pipeline_next failed: ${error?.message ?? error}`);
      if (++requestFailures >= REQUEST_FAILURE_LIMIT) return "error";
      await sleepActive(interval);
      continue;
    }
    const stoppedAfterOverview = await interruptReason();
    if (stoppedAfterOverview) return stoppedAfterOverview;
    if (!hasWork(work) && !wait) { await sleepActive(pauseFor); continue; }

    const waitReasonOf = tree => tree.branch !== branch ? "branch" : tree.dirty.length > 0 ? "dirty" : null;
    const tree = deps.tree();
    const reason = waitReasonOf(tree);
    if (reason) {
      const fresh = !wait || wait.reason !== reason;
      if (fresh) deps.notify(waitNotice(reason, tree));
      wait = { reason };
      Object.assign(status, { state: "waiting", waitReason: reason, waitFiles: tree.dirty.slice(0, FILES_SHOWN) });
      save();
      let left = fresh ? Math.min(REPORT_SOON_MS, interval) : pauseFor;
      while (left > interval) {
        await sleepActive(interval);
        left -= interval;
        if (await deps.lifecycle() !== "active" || waitReasonOf(deps.tree()) !== reason) { left = 0; break; }
      }
      await sleepActive(left);
      continue;
    }
    const cleared = wait !== null;
    wait = null;
    Object.assign(status, { state: "idle", waitReason: null, waitFiles: [], interrupted: null });
    if (!hasWork(work)) { save(); await sleepActive(cleared ? Math.min(REPORT_SOON_MS, interval) : pauseFor); continue; }

    const before = workSignature(work);
    if (interruptOnStop()) {
      const ready = verdict(await deps.beat({ state: "working" }));
      const stoppedBeforeStart = await localStop();
      if (stoppedBeforeStart || ready.stop) return stoppedBeforeStart ?? ready.stop;
      if (ready.transient) {
        if (++startFailures >= REQUEST_FAILURE_LIMIT) return "error";
        await sleepActive(interval);
        continue;
      }
      startFailures = 0;
      if (ready.paused) { await sleepActive(interval); continue; }
    }
    const target = work.items.find(item => item.modelTarget)?.modelTarget ?? work.head?.modelTarget;
    const refused = await execution.prepare?.(target ? { target } : {});
    if (refused) return refused;
    Object.assign(status, { state: "working" });
    save();
    const completed = await awaitRun(target);
    const { end, endedFor, pausedDuringRun } = completed;
    let { stopAfter } = completed;
    if (interruptOnStop() && stopAfter) return stopAfter;
    let paused = false;
    if (interruptOnStop()) {
      const current = verdict(await deps.beat({ state: "working" }));
      const stoppedAfterRun = await localStop();
      if (stoppedAfterRun || current.stop) return stoppedAfterRun ?? current.stop;
      paused = current.paused || current.transient;
    }
    const classified = execution.classify({ ...end, endedFor: end.endedFor === "qa-deferred" ? end.endedFor : endedFor ?? end.endedFor });
    const { outcome, line } = classified;
    if (outcome === "cancelled") return stopAfter ?? "error";
    Object.assign(status, { state: "idle", lastResult: line, lastLog: end.log });
    if (outcome === "qa-deferred" || outcome === "qa-error") {
      const safe = outcome === "qa-deferred" && !pausedDuringRun && !paused && endedFor !== "branch" && execution.hasQaRecovery?.();
      if (!safe) status.lastResult = "QA report continuation needs attention.";
      save();
      if (!safe) return "error";
      continue;
    }
    if (outcome === "limited") {
      limit = deps.now() + Math.max(0, classified.resumeIn);
      status.limitedUntil = new Date(classified.resumeAt).toISOString();
      if (!limitNoticed) deps.notify(fillNotice("limited", { time: noticeTime(classified.resumeAt, classified.resumeAt - classified.resumeIn) }));
      limitNoticed = true;
    } else limitNoticed = false;

    let progressed = null;
    if (!paused && outcome !== "limited") {
      try { progressed = workSignature(await deps.overview()) !== before; } catch { progressed = null; }
    }
    const stoppedAfterProgress = await interruptReason();
    if (stoppedAfterProgress) return stoppedAfterProgress;
    if (outcome === "branch" || outcome === "limited") {   }
    else if (outcome !== "success") { failures++; failureKinds.push("error"); }
    else if (progressed === false) { failures++; failureKinds.push("stuck"); }
    else { failures = 0; failureKinds = []; }

    const after = deps.tree();
    if (outcome !== "success" && after.dirty.length > 0) status.interrupted = { log: end.log };
    if (outcome === "branch") {
      deps.notify(fillNotice("branchEnded", { branch, current: after.current }));
      wait = { reason: "branch" };
      Object.assign(status, { state: "waiting", waitReason: "branch", waitFiles: after.dirty.slice(0, FILES_SHOWN) });
    }
    save();
    if (!stopAfter || stopAfter === "owner") {
      const report = await deps.beat({ state: wait ? "waiting" : "idle", ...(wait ? { waitReason: wait.reason } : {}),
        lastResult: line, ...(end.log ? { lastLog: end.log } : {}) });
      const settled = verdict(report);
      const stoppedAfterReport = await interruptReason();
      if (stoppedAfterReport) return stoppedAfterReport;
      if (settled.stop && !stopAfter) stopAfter = settled.stop;
      if (pausedDuringRun && settled.paused) deps.notify(fillNotice("pausedFinished", { branch }));
    }
    if (failures >= FAILURE_LIMIT) return failureKinds.every(kind => kind === "stuck") ? "stuck" : "error";
    if (stopAfter) return stopAfter;
  }
}
