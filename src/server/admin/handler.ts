import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "@/server/database-clock";
import { digest, verifyProof } from "./proof";
import { activeSession, beginLogin, verifyLogin } from "./session";
import { memberDetail, milestones, searchMembers } from "./members";
import { listProjects, projectDetail } from "./projects";
import { listRuns } from "./runs";
import { pipelineMetricsIn } from "./pipeline-metrics";
import { usageAnalyticsIn } from "./usage-analytics";
import { projectMetricsIn } from "./project-metrics";
import { dashboardMetricsIn } from "./dashboard-metrics";
import { billingMetricsIn } from "./billing-metrics";
import { operationsMetricsIn } from "./operations-metrics";
import { allowIsolatedBillingIn } from "./billing-evidence";
import { memberBilling } from "./member-billing";
import { billingMemberSchema, detailSchema, querySchema, supportSchema, projectQuerySchema, projectDetailSchema, runQuerySchema } from "./inputs";
import type { SettingsOutcome } from "./change-tickets";
import { accessPermissionsIn, isSettingsOperation, serveSettingsIn, settingsOperations } from "./settings";

type DB = Prisma.TransactionClient;
type Outcome = SettingsOutcome & { operatorId?: number; subject?: string };
type Input = { action: string; body: unknown; session: string; now: Date };
const actions = [
  "session/begin",
  "session/verify",
  "session/end",
  "access",
  "members/search",
  "members/detail",
  "members/milestones",
  "members/billing",
  "members/projects",
  "members/project",
  "members/runs",
  "metrics/pipelines",
  "metrics/analytics",
  "metrics/dashboard",
  "metrics/projects",
  "metrics/billing",
  "metrics/operations",
  ...settingsOperations,
];
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const closed = (status: number) => new Response(null, { status, headers });
async function lockMemberReferenceIn(tx: DB, memberRef: string) {
  const [member] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ${memberRef} FOR KEY SHARE`;
  return !!member;
}

async function dispatch(tx: DB, { action, body, session, now }: Input): Promise<Outcome> {
  if (action === "session/begin") return beginLogin(tx, body, now);
  if (action === "session/verify") return verifyLogin(tx, body, now);
  const operator = await activeSession(tx, session, now, action !== "access");
  if (!operator) return { status: 401 };
  const operatorId = operator.githubId;
  const allowed = (permission: string) => operator.permissions.includes(permission);
  const deny = { status: 403, operatorId };
  const invalid = { status: 400, operatorId };
  const missing = { status: 404, operatorId };
  if (action === "session/end") {
    await tx.adminSession.deleteMany({ where: { digest: digest(session) } });
    return { status: 200, operatorId, data: { closed: true } };
  }
  if (action === "access")
    return { status: 200, operatorId, data: { version: 1, asOf: now, permissions: await accessPermissionsIn(tx, operator) } };
  if (isSettingsOperation(action)) return { ...await serveSettingsIn(tx, action, operator, session, body, now), operatorId };
  if (action === "metrics/pipelines") return { ...await pipelineMetricsIn(tx, body, operator.permissions, now), operatorId };
  if (action === "metrics/analytics") return { ...await usageAnalyticsIn(tx, body, operator.permissions, now), operatorId };
  if (action === "metrics/dashboard") return { ...await dashboardMetricsIn(tx, body, operator.permissions, now), operatorId };
  if (action === "metrics/projects") return { ...await projectMetricsIn(tx, body, operator.permissions, now), operatorId };
  if (action === "metrics/billing") return { ...await billingMetricsIn(tx, body, operator.permissions, now), operatorId };
  if (action === "metrics/operations") return { ...await operationsMetricsIn(tx, body, operator.permissions, now), operatorId };
  if (!allowed("members.list")) return deny;
  if (action === "members/search") {
    const input = querySchema.safeParse(body);
    if (!input.success) return invalid;
    return { status: 200, operatorId, data: await searchMembers(tx, input.data, now) };
  }
  if (!allowed("members.read")) return deny;
  if (action === "members/billing") {
    if (!allowed("members.billing")) return deny;
    const input = billingMemberSchema.safeParse(body);
    if (!input.success) return invalid;
    if (!await allowIsolatedBillingIn(tx)) return deny;
    const { memberRef, page, reasonCode } = input.data;
    if (!await lockMemberReferenceIn(tx, memberRef)) return { ...missing, reason: reasonCode };
    const data = await memberBilling(tx, memberRef, page, now);
    return { status: data ? 200 : 404, operatorId, subject: memberRef, reason: reasonCode, data };
  }
  if (action === "members/detail") {
    const input = detailSchema.safeParse(body);
    if (!input.success) return invalid;
    if (input.data.tab === "projects" && !allowed("members.projects")) return deny;
    if (!await lockMemberReferenceIn(tx, input.data.memberRef)) return missing;
    const data = await memberDetail(tx, input.data, now);
    return { status: data ? 200 : 404, operatorId, subject: input.data.memberRef, data };
  }
  if (action === "members/projects" || action === "members/project" || action === "members/runs") {
    if (!allowed("members.projects") || !allowed("projects.read")) return deny;
    if (action === "members/runs") {
      if (!allowed("members.milestones") || !allowed("pipelines.read")) return deny;
      const input = runQuerySchema.safeParse(body);
      if (!input.success) return invalid;
      if (!await lockMemberReferenceIn(tx, input.data.memberRef)) return { ...missing, reason: input.data.reasonCode };
      const data = await listRuns(tx, input.data, now);
      return { status: data ? 200 : 404, operatorId, subject: input.data.supportId, reason: input.data.reasonCode, data };
    }
    if (action === "members/projects") {
      const input = projectQuerySchema.safeParse(body);
      if (!input.success) return invalid;
      if (!await lockMemberReferenceIn(tx, input.data.memberRef)) return missing;
      const data = await listProjects(tx, input.data, now);
      return data ? { status: 200, operatorId, subject: input.data.memberRef, data } : { status: 404, operatorId };
    }
    const input = projectDetailSchema.safeParse(body);
    if (!input.success) return invalid;
    if (!await lockMemberReferenceIn(tx, input.data.memberRef)) return missing;
    const data = await projectDetail(tx, input.data, now);
    return data ? { status: 200, operatorId, subject: input.data.supportId, data } : { status: 404, operatorId };
  }
  if (!allowed("members.milestones")) return deny;
  const input = supportSchema.safeParse(body);
  if (!input.success) return invalid;
  if (!await lockMemberReferenceIn(tx, input.data.memberRef)) return { ...missing, reason: input.data.reasonCode };
  const data = await milestones(tx, input.data.memberRef, now);
  return { status: data ? 200 : 404, operatorId, subject: input.data.memberRef, reason: input.data.reasonCode, data };
}
export async function serveAdmin(request: Request, db: PrismaClient): Promise<Response> {
  const route = new URL(request.url).pathname;
  const action = route.slice("/api/admin/v1/".length);
  if (
    route !== "/api/admin/v1/" + action ||
    !actions.includes(action) ||
    request.method !== (action === "access" ? "GET" : "POST")
  )
    return closed(404);
  try {
    if (!request.headers.has("x-admin-proof")) return closed(403);
    if (Number(request.headers.get("content-length")) > 8192) return closed(413);
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return closed(413);
      }
      chunks.push(chunk.value);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    const nonce = verifyProof(request, raw, route, Date.now());
    if (!nonce) return closed(403);
    const session = request.headers.get("x-admin-session") ?? "";
    let body: unknown;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      if (!isSettingsOperation(action)) return closed(400);
    }
    const lockOperators = action.startsWith("session/") || action.startsWith("changes/") || action === "settings/operators";
    const result = await db.$transaction(
      async (tx) => {
        if (lockOperators) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('stagekeeper.admin.operators'))`;
        } else {
          await tx.$executeRaw`
            SELECT set_config('lock_timeout', '1500ms', true)
            WHERE (SELECT setting FROM pg_settings WHERE name = 'lock_timeout')::integer NOT BETWEEN 1 AND 1500
          `;
        }
        const now = await readDatabaseClockIn(tx);
        if (action === "session/begin") {
          await tx.adminNonce.deleteMany({ where: { expiresAt: { lte: now } } });
          await tx.adminSession.deleteMany({ where: { expiresAt: { lte: now } } });
        }
        const unique = await tx.adminNonce.createMany({
          data: [{ id: nonce, expiresAt: new Date(now.getTime() + 120000) }],
          skipDuplicates: true,
        });
        if (!unique.count) return { status: 403 };
        const outcome = await dispatch(tx, { action, session, body, now });
        await tx.adminAccessLog.create({
          data: {
            requestId: nonce,
            operatorId: outcome.operatorId,
            action,
            subject: outcome.status === 200 ? outcome.subject : undefined,
            reason: outcome.reason,
            status: outcome.status,
            at: outcome.auditAt ?? now,
            ...outcome.audit,
          },
        });
        return outcome;
      },
      { isolationLevel: lockOperators ? "ReadCommitted" : "RepeatableRead", timeout: 7500 },
    );
    if (result.status !== 200 || !("data" in result)) return closed(result.status);
    return Response.json(result.data, { headers });
  } catch {
    return closed(503);
  }
}
