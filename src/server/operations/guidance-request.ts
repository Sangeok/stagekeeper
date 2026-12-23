import type { PrismaClient } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "@/server/database-clock";
import { guidanceTarget, matchesGuidanceDatabaseIn, matchesGuidanceHost } from "./guidance-environment";
import { readServiceGuidanceIn } from "./guidance-read";

type GuidanceDatabase = Pick<PrismaClient, "$queryRaw" | "$transaction">;
type GuidanceMember = { id: string; webSessionVersion: number; restricted: boolean };
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
const GUIDANCE_GATE_TIMEOUT_MS = 750;
const closed = (status: number) => new Response(null, { status, headers: PRIVATE_HEADERS });

export async function canShowServiceGuidance(
  db: GuidanceDatabase,
  env: NodeJS.ProcessEnv,
  headers: () => Promise<Pick<Headers, "get">>,
): Promise<boolean> {
  const target = guidanceTarget(env);
  if (!target) return false;
  try {
    if (!matchesGuidanceHost(target, await headers())) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        matchesGuidanceDatabaseIn(db, target),
        new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), GUIDANCE_GATE_TIMEOUT_MS); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

export async function handleServiceGuidance(
  db: GuidanceDatabase,
  env: NodeJS.ProcessEnv,
  request: Request,
  authenticate: () => Promise<GuidanceMember | null>,
): Promise<Response> {
  const target = guidanceTarget(env);
  if (!target || !matchesGuidanceHost(target, request.headers)) return closed(404);
  const url = URL.parse(request.url);
  if (!url || url.pathname !== "/api/service-guidance" || url.username || url.password || url.hash) return closed(404);
  if (target.mode === "production" ? url.origin !== target.origin
    : url.protocol !== "http:" || url.port !== new URL(target.origin).port
      || (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")) return closed(404);
  const params = [...url.searchParams];
  if (params.length !== 1 || params[0][0] !== "surface") return closed(400);
  const surface = params[0][1];
  if (surface !== "projects" && surface !== "devices") return closed(400);
  if (request.method !== "GET") return closed(405);

  try {
    if (!await matchesGuidanceDatabaseIn(db, target)) return closed(404);
    const member = await authenticate();
    if (!member?.id) return closed(401);
    if (member.restricted) return closed(403);
    return await db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: member.id }, select: { restrictedAt: true, webSessionVersion: true } });
      if (!user || user.webSessionVersion !== member.webSessionVersion) return closed(401);
      if (user.restrictedAt !== null) return closed(403);
      const asOf = await readDatabaseClockIn(tx);
      return Response.json(await readServiceGuidanceIn(tx, surface, asOf), { headers: PRIVATE_HEADERS });
    }, { isolationLevel: "RepeatableRead" });
  } catch {
    return closed(503);
  }
}
