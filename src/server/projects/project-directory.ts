import { Prisma, type PrismaClient } from "@/generated/prisma/client";

export type ProjectReader = { userId: string; webSessionVersion: number };
type Db = Pick<PrismaClient, "$transaction">;
type Tx = Prisma.TransactionClient;
type Key = { createdAt: Date; id: string };
export type DirectoryProject = Key & {
  name: string;
  repositoryProjectId: string | null;
  slug: string | null;
  connection: "none" | "connected" | "disconnected";
  materialized: boolean;
};

export function parseProjectPageKey(value: string): Key | null {
  if (typeof value !== "string" || value.length > 700 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const [time, id, ...rest] = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const createdAt = new Date(time);
    if (rest.length || typeof time !== "string" || createdAt.toISOString() !== time ||
      typeof id !== "string" || !id || id.length > 190 || id.includes("\u0000")) return null;
    return { createdAt, id };
  } catch { return null; }
}

export function projectReadPage<T extends Key>(rows: T[]) {
  const items = rows.slice(0, 20);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > items.length && last ? Buffer.from(JSON.stringify([last.createdAt.toISOString(), last.id])).toString("base64url") : null };
}

function directory(owner: string) {
  return Prisma.sql`
    SELECT s.id, COALESCE(p.name, s.name) AS name, CASE WHEN p.id=s.id THEN p."createdAt" ELSE s."createdAt" END AS "createdAt",
      s."repositoryProjectId", p.slug, true AS materialized,
      CASE WHEN p.id IS NULL THEN 'none' WHEN p."disconnectedAt" IS NOT NULL THEN 'disconnected' ELSE 'connected' END AS connection
    FROM "ProjectSpace" s
    LEFT JOIN "Project" p ON p.id=s."repositoryProjectId"
    WHERE s."ownerUserId"=${owner}
      AND (s."repositoryProjectId" IS NULL OR p."ownerUserId"=s."ownerUserId")
      AND NOT EXISTS (SELECT 1 FROM "Project" collision WHERE collision.id=s.id AND collision.id IS DISTINCT FROM p.id)
      AND NOT EXISTS (SELECT 1 FROM "ProjectSpace" collision WHERE collision.id=p.id AND collision.id<>s.id)
      AND NOT EXISTS (SELECT 1 FROM "ProjectSpace" collision WHERE collision."repositoryProjectId"=s.id AND collision.id<>s.id)
    UNION ALL
    SELECT p.id, p.name, p."createdAt", p.id, p.slug, false AS materialized,
      CASE WHEN p."disconnectedAt" IS NULL THEN 'connected' ELSE 'disconnected' END AS connection
    FROM "Project" p WHERE p."ownerUserId"=${owner}
      AND NOT EXISTS (SELECT 1 FROM "ProjectSpace" s WHERE s.id=p.id OR s."repositoryProjectId"=p.id)`;
}

export async function readProjectSpaceIn(tx: Tx, owner: string, id: string) {
  const [row] = await tx.$queryRaw<DirectoryProject[]>`
    SELECT * FROM (${directory(owner)}) d WHERE d.id=${id} LIMIT 1`;
  return row ?? null;
}

async function readable(tx: Tx, s: ProjectReader) {
  if (!s?.userId || !Number.isSafeInteger(s.webSessionVersion)) return false;
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id=${s.userId}
    AND "webSessionVersion"=${s.webSessionVersion} AND "restrictedAt" IS NULL FOR SHARE`;
  return rows.length === 1;
}

export function readProjectSpace(db: Db, session: ProjectReader, id: string) {
  return db.$transaction(async tx => await readable(tx, session) ? readProjectSpaceIn(tx, session.userId, id) : null);
}

export function readProjectSpaceForRepository(db: Db, session: ProjectReader, repositoryId: string) {
  return db.$transaction(async tx => {
    if (!await readable(tx, session)) return null;
    const [row] = await tx.$queryRaw<DirectoryProject[]>`SELECT * FROM (${directory(session.userId)}) d WHERE d."repositoryProjectId"=${repositoryId} LIMIT 1`;
    return row ?? null;
  });
}

export function readProjectDirectory(db: Db, session: ProjectReader, cursor?: string, filter: { disconnectedAt?: null } = {}) {
  return db.$transaction(async tx => {
    const key = cursor === undefined ? null : parseProjectPageKey(cursor);
    if (!await readable(tx, session) || (cursor !== undefined && !key)) return projectReadPage<DirectoryProject>([]);
    const cut = key ? Prisma.sql`AND (d."createdAt", d.id) < (${key.createdAt}, ${key.id})` : Prisma.empty;
    const connection = filter.disconnectedAt === null ? Prisma.sql`AND d.connection <> 'disconnected'` : Prisma.empty;
    const rows = await tx.$queryRaw<DirectoryProject[]>`SELECT * FROM (${directory(session.userId)}) d WHERE true ${connection} ${cut}
      ORDER BY d."createdAt" DESC, d.id DESC LIMIT 21`;
    return projectReadPage(rows);
  });
}
