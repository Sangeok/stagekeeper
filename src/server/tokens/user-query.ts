import type { PrismaClient } from "@/generated/prisma/client";
import type { UserTokenRecord } from "./user-credential";

const validity = { revokedAt: true, expiresAt: true } as const;

export function findUserTokenByHash(hash: string, db: PrismaClient): Promise<UserTokenRecord | null> {
  return db.userToken.findUnique({
    where: { hash, user: { restrictedAt: null } },
    select: { id: true, userId: true, ...validity, sessionApprovals: true, parentTokenId: true, parent: { select: validity } },
  });
}
