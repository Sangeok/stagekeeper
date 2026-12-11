import "server-only";

import { limitedUntil } from "@harness/shared/execution/runner-contract.mjs";
import { needsHumanDecision } from "@/fsd/entities/board-item";
import { prisma } from "@/server/db";
import { latestBoard } from "@/server/pipeline/api.server";
import { loadExecutionFacts } from "@/server/pipeline/api";
import { readRunnerState } from "@/server/runners/api.server";
import type { RunnerView } from "@/server/runners/contracts";
import { signinCode, type RunnerFacts } from "../model/runner";
import { deriveTurn, turnItemOf, type Turn } from "../model/turn";

export type TurnData = { turn: Turn; inboxCount: number; inboxKeys: string[]; runner: RunnerFacts };

export function runnerFacts(view: RunnerView): RunnerFacts {
  const row = view.runner;
  return {
    runner: row === null ? null : {
      client: row.client, mode: row.mode, host: row.host, branch: row.branch, permission: row.permission, autostart: row.autostart, state: row.state,
      waitReason: row.waitReason, stopReason: row.stopReason, signinCode: row.stopReason === "signin" ? signinCode(row.lastResult) : null,
      limitedUntil: limitedUntil(row.lastResult)?.toISOString() ?? null,
      seenAt: row.seenAt.toISOString(), idleSince: row.idleSince?.toISOString() ?? null, lastActivity: view.lastActivity?.toISOString() ?? null,
    },
    paused: view.pausedAt !== null,
    renderedAt: view.renderedAt.toISOString(),
  };
}

export async function loadTurn(projectId: string): Promise<TurnData> {
  const board = latestBoard(projectId);
  const executions = board.then(rows => loadExecutionFacts(prisma, projectId, rows.map(row => ({
    id: row.id, key: row.backlogItem.key, agent: row.agent, updatedAt: row.updatedAt,
  }))));
  const [rows, facts, tokenCount, workspaceCount, , failures, runner] = await Promise.all([
    board,
    executions,
    prisma.userToken.count({ where: {
      user: { ownedProjects: { some: { id: projectId } } }, parentTokenId: null, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    } }),
    prisma.workspace.count({ where: { projectId } }),
    prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { id: true } }),
    prisma.acceptanceFailure.findMany({ where: { clearedAt: null, boardItem: { projectId } }, select: { boardItemId: true } }),
    readRunnerState(projectId),
  ]);

  const executionByItem = new Map(facts.map(fact => [fact.boardItemId, fact]));
  const failedIds = new Set(failures.map((f) => f.boardItemId));
  const items = rows.map((r) => turnItemOf(
    { key: r.backlogItem.key, status: r.status, agent: r.agent, acceptedAt: r.acceptedAt, updatedAt: r.updatedAt },
    executionByItem.get(r.id),
    failedIds.has(r.id),
    runner.renderedAt.getTime(),
  ));

  const inboxKeys = items.filter((i) => needsHumanDecision({ status: i.status, gate: i.gate })).map((i) => i.key);
  return {
    turn: deriveTurn(items, { tokenIssued: tokenCount > 0, rosterSynced: workspaceCount > 0 }),
    inboxCount: inboxKeys.length,
    inboxKeys,
    runner: runnerFacts(runner),
  };
}
