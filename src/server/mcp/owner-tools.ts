import { allowsSessionApprovals } from "@harness/app-core/plans/entitlement.mjs";
import type { McpServer } from "@modelcontextprotocol/server";
import { NOT_YOURS, PROJECT_REQUIRED } from "@/server/projects/api";
import type { ProjectAccess } from "@/server/projects/contracts";
import type { PipelineNext } from "@/server/pipeline/contracts";
import type { ServerResult } from "@/server/result";
import { failureBody, type ServerFailure, type RequestRateFailure } from "@/server/result";
import { z } from "zod";

export const OWNER_TOOL_NAMES = ["gate_approve"] as const;

export const SESSION_APPROVALS_OFF = "Session approvals are off for this device. Turn them on in Settings → Connected devices on the Stagekeeper web, or approve in the Inbox.";

export type OwnerToolDeps = {
  requestLimit(projectId: string): Promise<RequestRateFailure | null>;
  gate(projectId: string, userId: string, input: { key: string; gate: string; planCommit?: string; gateEntry?: { runId: string; entryId: string } }): Promise<ServerResult<{ item: { agent: string; status: string }; next: PipelineNext }>>;
  access(projectId: string): Promise<ProjectAccess>;
  projectFor(slug: string, userId: string): Promise<string | null>;
};

type Ctx = { http?: { authInfo?: { extra?: Record<string, unknown> } } };
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v) }] });
const fail = (failure: string | ServerFailure) => ({ content: [{ type: "text" as const, text: JSON.stringify(typeof failure === "string" ? { error: failure } : failureBody(failure)) }], isError: true });

function credential(ctx: Ctx) {
  const extra = ctx.http?.authInfo?.extra;
  const userId = extra?.userId, tokenId = extra?.tokenId;
  if (typeof userId !== "string" || typeof tokenId !== "string") throw new Error("unauthenticated");
  return { userId, sessionApprovals: extra?.delegated === false && extra?.sessionApprovals === true };
}

export function registerOwnerTools(server: McpServer, deps: OwnerToolDeps) {
  server.registerTool("gate_approve", {
    description: "Call only when the user asked in this conversation to approve. Pass project from harness.json project.slug. Owner only: open the gate the item is waiting at — pass the gate id from pipeline_next (before-plan, before-implement, before-verify, before-accept, before-doc-audit, before-scout). before-implement needs a validation record and the planCommit from board_get. Returns the item and next — act on next in the same turn. Send back, hold, reopen, and discard stay web only. If next advice fails after approval, the error says the gate approval was recorded. Call pipeline_next with the item key; do not retry gate_approve.",
    inputSchema: z.object({ project: z.string().optional(), key: z.string(), gate: z.string(), planCommit: z.string().optional(), gateEntry: z.object({ runId: z.string(), entryId: z.string() }).optional() }),
  }, async ({ project, ...input }, ctx: Ctx) => {
    const { userId, sessionApprovals } = credential(ctx);
    if (typeof project !== "string") return fail(PROJECT_REQUIRED);
    const projectId = await deps.projectFor(project, userId);
    if (projectId === null) return fail(NOT_YOURS);
    const access = await deps.access(projectId);
    if (!access.available) return fail(access.reason);
    if (!sessionApprovals) return fail(SESSION_APPROVALS_OFF);
    if (!allowsSessionApprovals(access.plan)) return fail(`session approvals are not on the ${access.plan} plan — approve in the Inbox, or upgrade the plan`);
    const limited = await deps.requestLimit(projectId);
    if (limited) return fail(limited);
    const r = await deps.gate(projectId, userId, input);
    if (!r.ok) return fail(r);
    return text(r.item);
  });
}
