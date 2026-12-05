import { runnerNextSignalAt, runnerSignalAt, runnerStatus } from "@harness/app-core/execution/runner-status.mjs";

export type TurnRunner = {
  client: "claude" | "codex";
  mode: "session" | "resident";
  host: string;
  branch: string | null;
  permission: "auto" | "allowlist" | "scoped" | null;
  autostart: boolean;
  state: "idle" | "working" | "waiting" | "stopped";
  waitReason: "dirty" | "branch" | null;
  stopReason: "owner" | "stuck" | "error" | "plan" | "signin" | null;
  signinCode: SigninCode | null;
  limitedUntil: string | null;
  seenAt: string;
  idleSince: string | null;
  lastActivity: string | null;
};

export type RunnerFacts = { runner: TurnRunner | null; paused: boolean; renderedAt: string };

export const RUNNER_LINES = {
  sessionIdle: "Runner: watching in Claude Code on {host}",
  residentIdle: "Runner: running in the background on {host} ({branch})",
  sessionWorking: "Runner: working in Claude Code on {host}",
  residentWorking: "Runner: working in the background on {host} ({branch})",
  checked: "checked {n} min ago",
  nextCheck: "next check in about {n} min",
  lastActivity: "last activity {n} min ago",
  waitingDirty: "Runner on {host} is waiting: commit or stash the changes on {branch}, and it continues.",
  waitingBranch: "Runner on {host} is waiting: switch back to {branch}, and it continues.",
  waitingLimitMinutes: "Runner on {host} is waiting for Claude's usage limit and continues in about {n} min.",
  waitingLimitHours: "Runner on {host} is waiting for Claude's usage limit and continues in about {n} h.",
  paused: "Runner paused — it starts nothing new.",
  pausedWorking: "Work already running finishes first.",
  silent: "No signal from the runner on {host} for {n} min.",
  stopped: "Runner on {host} stopped: {reason}. Start it again in Claude Code.",
  codexStopped: "Runner on {host} stopped: {reason}. Start it again with $harness-background in Codex.",
  stoppedUntilSignIn: "Runner on {host} stopped. It starts again when you sign in.",
  signInRefused: "Runner on {host} did not start at sign-in: {reason}. It tries again at the next sign-in, or start it in Claude Code.",
  autostart: "starts at sign-in",
  allowlist: "allow-list only",
  scoped: "scoped tools",
  editGuard: "pause before you edit {branch}",
} as const;

export const RUNNER_STOP_REASONS = {
  stuck: "the same steps came back three times without progress",
  error: "it hit an error — check the session or its log",
  plan: "the background runner needs Pro",
} as const;

export const RUNNER_SIGNIN_REASONS = {
  dirty: "{branch} had uncommitted changes",
  "autostart-branch": "the checkout was not on {branch}",
  detached: "the checkout was not on a branch",
  "push-url": "a remote has its own push URL",
  "checkout-in-use": "another watch or runner was using the checkout",
  other: "see the runner log",
} as const;
export type SigninCode = keyof typeof RUNNER_SIGNIN_REASONS;
export const signinCode = (value: string | null): SigninCode =>
  value !== null && Object.hasOwn(RUNNER_SIGNIN_REASONS, value) ? value as SigninCode : "other";

export const RUNNER_SHORT = {
  sessionIdle: "Runner: watching on {host}",
  residentIdle: "Runner: running on {host}",
  working: "Runner: working on {host}",
  waiting: "Runner: waiting on {host}",
  paused: "Runner: paused",
  silent: "Runner: no signal from {host}",
  stopped: "Runner: stopped on {host}",
} as const;

export const RUNNER_VERSION_LINE = "Runners on plugin 0.5.13 or later show their status here.";
export const RUNNER_FREE_LINE = "The background runner opens on Pro.";

export type RunnerSegment = { text: string; code?: boolean };
export type RunnerLine = RunnerSegment[];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const minutesSince = (from: string, now: number) => Math.max(0, now - Date.parse(from)) / MINUTE;
const ago = (from: string, now: number) => String(Math.max(1, Math.ceil(minutesSince(from, now))));

export function fillLine(template: string, values: Record<string, string>): RunnerLine {
  const out: RunnerLine = [];
  for (const part of template.split(/(\{[a-z]+\})/)) {
    if (part === "") continue;
    const name = /^\{([a-z]+)\}$/.exec(part)?.[1];
    if (name === undefined || values[name] === undefined) out.push({ text: part });
    else out.push(name === "host" || name === "branch" ? { text: values[name], code: true } : { text: values[name] });
  }
  return out;
}

const join = (...lines: RunnerLine[]): RunnerLine => lines.flatMap((line, index) => index === 0 ? line : [{ text: " · " }, ...line]);
export const lineText = (line: RunnerLine): string => line.map((segment) => segment.text).join("");

const toDates = (runner: TurnRunner) => ({
  mode: runner.mode, state: runner.state, seenAt: new Date(runner.seenAt),
  idleSince: runner.idleSince ? new Date(runner.idleSince) : null,
});
const activity = (runner: TurnRunner) => runner.lastActivity === null ? null : new Date(runner.lastActivity);
const NEXT_CHECK_SHOWN_AFTER = 2 * MINUTE;
const nextCheck = (runner: TurnRunner, now: number): RunnerLine[] => {
  const next = runnerNextSignalAt(toDates(runner));
  if (next === null || next.getTime() - now <= NEXT_CHECK_SHOWN_AFTER) return [];
  return [fillLine(RUNNER_LINES.nextCheck, { n: String(Math.ceil((next.getTime() - now) / MINUTE)) })];
};

const usageLimitLeft = (runner: TurnRunner, now: number): number | null => {
  if (runner.state !== "idle" || runner.limitedUntil === null) return null;
  const left = Date.parse(runner.limitedUntil) - now;
  return left > 0 ? left : null;
};
const usageLimitLine = (left: number, values: Record<string, string>): RunnerLine => {
  const minutes = Math.ceil(left / MINUTE);
  return minutes < 60
    ? fillLine(RUNNER_LINES.waitingLimitMinutes, { ...values, n: String(minutes) })
    : fillLine(RUNNER_LINES.waitingLimitHours, { ...values, n: String(Math.round(left / HOUR)) });
};

export type RunnerLiveness = "live" | "silent" | "stopped";
export function runnerLiveness(runner: TurnRunner, now: number): RunnerLiveness {
  return runnerStatus(toDates(runner), activity(runner), new Date(now));
}

export function hasLiveRunner(facts: RunnerFacts | undefined, now: number): boolean {
  return facts?.runner != null && runnerLiveness(facts.runner, now) === "live";
}

export function runnerMovesWork(facts: RunnerFacts | undefined, now: number): boolean {
  if (facts === undefined || facts.runner === null || runnerLiveness(facts.runner, now) !== "live") return false;
  if (facts.runner.state === "working") return true;
  return !facts.paused && facts.runner.state !== "waiting";
}

export const showsPauseControl = (facts: RunnerFacts | undefined): boolean => facts !== undefined && (facts.runner !== null || facts.paused);

function fullRunnerLine(facts: RunnerFacts, now: number): RunnerLine | null {
  const { runner, paused } = facts;
  if (runner === null) return paused ? fillLine(RUNNER_LINES.paused, {}) : null;
  const values = { host: runner.host, branch: runner.branch ?? "" };
  const liveness = runnerLiveness(runner, now);
  if (liveness === "stopped") {
    if (runner.stopReason === "owner") return fillLine(RUNNER_LINES.stoppedUntilSignIn, values);
    if (runner.stopReason === "signin") {
      return fillLine(RUNNER_LINES.signInRefused.replace("{reason}", RUNNER_SIGNIN_REASONS[runner.signinCode ?? "other"]), values);
    }
    return fillLine(runner.client === "codex" ? RUNNER_LINES.codexStopped : RUNNER_LINES.stopped,
      { ...values, reason: RUNNER_STOP_REASONS[runner.stopReason ?? "error"] });
  }
  if (liveness === "silent") {
    const since = runnerSignalAt(toDates(runner), activity(runner)).toISOString();
    return fillLine(RUNNER_LINES.silent, { ...values, n: String(Math.floor(minutesSince(since, now))) });
  }
  const suffixes: RunnerLine[] = [];
  if (runner.mode === "resident" && runner.autostart) suffixes.push(fillLine(RUNNER_LINES.autostart, {}));
  if (runner.mode === "resident" && runner.permission === "allowlist") suffixes.push(fillLine(RUNNER_LINES.allowlist, {}));
  if (runner.client === "codex" && runner.permission === "scoped") suffixes.push(fillLine(RUNNER_LINES.scoped, {}));
  if (paused) {
    const line = runner.state === "working"
      ? [...fillLine(RUNNER_LINES.paused, {}), { text: " " }, ...fillLine(RUNNER_LINES.pausedWorking, {})]
      : fillLine(RUNNER_LINES.paused, {});
    return join(line, ...nextCheck(runner, now), ...suffixes);
  }
  if (runner.state === "waiting") {
    return join(fillLine(runner.waitReason === "branch" ? RUNNER_LINES.waitingBranch : RUNNER_LINES.waitingDirty, values), ...suffixes);
  }
  const limitLeft = usageLimitLeft(runner, now);
  if (limitLeft !== null) return join(usageLimitLine(limitLeft, values), ...suffixes);
  const resident = runner.mode === "resident";
  if (runner.state === "working" && !resident) {
    const since = runnerSignalAt(toDates(runner), activity(runner)).toISOString();
    return join(fillLine(RUNNER_LINES.sessionWorking, values), fillLine(RUNNER_LINES.lastActivity, { n: ago(since, now) }), ...suffixes);
  }
  const main = runner.state === "working" ? RUNNER_LINES.residentWorking : resident ? RUNNER_LINES.residentIdle : RUNNER_LINES.sessionIdle;
  const guard = runner.state === "working" ? [fillLine(RUNNER_LINES.editGuard, values)] : [];
  return join(fillLine(main, values), fillLine(RUNNER_LINES.checked, { n: ago(runner.seenAt, now) }), ...nextCheck(runner, now), ...guard, ...suffixes);
}

function shortRunnerLine(facts: RunnerFacts, now: number): RunnerLine | null {
  const { runner, paused } = facts;
  if (runner === null) return paused ? fillLine(RUNNER_SHORT.paused, {}) : null;
  const values = { host: runner.host };
  const liveness = runnerLiveness(runner, now);
  if (liveness === "stopped") return fillLine(RUNNER_SHORT.stopped, values);
  if (liveness === "silent") return fillLine(RUNNER_SHORT.silent, values);
  if (paused) return fillLine(RUNNER_SHORT.paused, {});
  if (runner.state === "waiting" || usageLimitLeft(runner, now) !== null) return fillLine(RUNNER_SHORT.waiting, values);
  if (runner.state === "working") return fillLine(RUNNER_SHORT.working, values);
  return fillLine(runner.mode === "resident" ? RUNNER_SHORT.residentIdle : RUNNER_SHORT.sessionIdle, values);
}

const identifyClient = (facts: RunnerFacts, line: RunnerLine | null): RunnerLine | null =>
  line !== null && facts.runner?.client === "codex" ? [{ text: "Codex · " }, ...line] : line;

export const runnerLine = (facts: RunnerFacts, now: number): RunnerLine | null => identifyClient(facts, fullRunnerLine(facts, now));
export const runnerShortLine = (facts: RunnerFacts, now: number): RunnerLine | null => identifyClient(facts, shortRunnerLine(facts, now));
