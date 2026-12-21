import { qaAgent } from "./fixture.mjs";

const callLimit = 32;
const nextOperations = new Set(["read", "close"]);
const nextStages = new Set(["access", "arguments", "guard", "transport", "response", "complete"]);
const nextReasons = new Set(["ok", "binding", "installation", "input", "receipt", "ownership", "domain", "protocol", "transport", "response", "closed", "unknown"]);
const recoveryReasons = new Map([
  ["deferred", new Set(["report", "reconcile"])],
  ["complete", new Set(["closed"])],
  ["stopped", new Set(["already-active", "artifact-changed", "binding-invalid", "board-changed", "budget-insufficient", "budget-unknown",
    "check-failed", "closure-refused", "closure-unconfirmed", "conflict", "defer-refused", "evidence-unconfirmed", "expired", "handoff-changed",
    "interrupted", "owner-changed", "receipt-changed", "report-conflict", "report-invalid", "role-call-refused", "settlement-unconfirmed",
    "stale", "status-unsupported", "submission-unconfirmed", "target-changed", "turn-not-started", "unsupported-client", "worktree-changed"])],
]);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const fulfilled = result => result.status === "fulfilled" ? result.value : null;

export function createQaDiagnostics(models) {
  const role = { dispatched: false, turnAuthorized: false, settled: false };
  const recovery = { deferred: false, stage: null, reason: null };
  const agentNext = { observed: null, omitted: null, calls: [] };
  const roleToolFailures = { total: null, reportSubmit: null, agentNext: null, other: null, expected: null };
  const summary = { driver: models ? "model" : "scripted", stage: "preflight", role, recovery, agentNext, roleToolFailures,
    ledger: { reports: null, acceptedTerminals: null, closed: null, refused: null, extraRuns: null, usageDelta: null } };

  function recordRole(event, expectedRefusal) {
    try {
      const expected = !models && typeof expectedRefusal === "boolean" ? expectedRefusal : null;
      if (event?.event === "qa-agent-next") {
        const { operation, stage, reason, transportAttempted } = event;
        const ordinal = (agentNext.observed ?? 0) + 1;
        if (agentNext.calls.length < callLimit) {
          agentNext.calls.push({ ordinal, operation: nextOperations.has(operation) ? operation : null, stage: nextStages.has(stage) ? stage : null,
            reason: nextReasons.has(reason) ? reason : "unknown", transportAttempted: typeof transportAttempted === "boolean" ? transportAttempted : null,
            expectedRefusal: expected });
        }
        agentNext.observed = ordinal;
        agentNext.omitted = ordinal - agentNext.calls.length;
      } else if (event?.event === "role-tool-failed") {
        const tool = event.tool === "report_submit" ? "reportSubmit" : event.tool === "agent_next" ? "agentNext" : "other";
        roleToolFailures.total = (roleToolFailures.total ?? 0) + 1;
        roleToolFailures[tool] = (roleToolFailures[tool] ?? 0) + 1;
        if (expected) roleToolFailures.expected = (roleToolFailures.expected ?? 0) + 1;
      }
    } catch { }
  }

  return {
    summary,
    recordRecovery(event) {
      try {
        if (event?.event !== "qa-handoff-recovery") return;
        const { stage, reason } = event;
        const allowed = recoveryReasons.get(stage);
        if (!allowed) return;
        if (stage === "deferred" && allowed.has(reason)) recovery.deferred = true;
        recovery.stage = stage;
        recovery.reason = allowed.has(reason) ? reason : "unknown";
      } catch { }
    },
    wrapRole(operations) {
      role.dispatched = true;
      return {
        ...operations,
        record: recordRole,
        async beforeQaReportTurn() {
          await operations.beforeQaReportTurn();
          role.turnAuthorized = true;
        },
        qaReportSettled() {
          operations.qaReportSettled();
          role.settled = true;
          if (!role.turnAuthorized) return;
          agentNext.observed ??= 0;
          agentNext.omitted ??= 0;
          roleToolFailures.total ??= 0;
          roleToolFailures.reportSubmit ??= 0;
          roleToolFailures.agentNext ??= 0;
          roleToolFailures.other ??= 0;
          if (!models) roleToolFailures.expected ??= 0;
        },
      };
    },
    async captureLedger(db, { projectId, userId }, { board, receipt, binding, step, baseline }) {
      const [runResult, extraResult, usageResult] = await Promise.allSettled([
        Promise.resolve().then(() => db.agentRun.findFirst({
          where: { id: receipt.agentRunId, projectId, agent: qaAgent, pipelineRunId: binding.entry.runId, pipelineEntryId: binding.entry.entryId },
          select: { closedAt: true, refused: true, _count: { select: {
            reports: { where: { boardItemId: board.id, actor: qaAgent } },
            steps: { where: { stepId: step, accepted: true, outcome: "ok" } },
          } } },
        })),
        Promise.resolve().then(() => db.agentRun.count({ where: { projectId, id: { notIn: baseline.agents.map(row => row.id) } } })),
        Promise.resolve().then(() => db.user.findUnique({ where: { id: userId }, select: { usageRunCount: true, usageWindowStartedAt: true } })),
      ]);
      const run = fulfilled(runResult), usage = fulfilled(usageResult);
      const currentUsage = count(usage?.usageRunCount), baselineUsage = count(baseline.usage.usageRunCount);
      const usageDelta = currentUsage !== null && baselineUsage !== null && usage.usageWindowStartedAt instanceof Date
        && Number(usage.usageWindowStartedAt) === Number(baseline.usage.usageWindowStartedAt) ? currentUsage - baselineUsage : null;
      summary.ledger = {
        reports: count(run?._count?.reports), acceptedTerminals: count(run?._count?.steps),
        closed: run?.closedAt === null ? false : run?.closedAt instanceof Date && Number.isFinite(Number(run.closedAt)) ? true : null,
        refused: count(run?.refused), extraRuns: count(fulfilled(extraResult)), usageDelta,
      };
    },
  };
}
