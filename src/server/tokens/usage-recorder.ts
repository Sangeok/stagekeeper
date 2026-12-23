export type TokenUsageRecorder = (tokenId: string, at: Date) => Promise<void>;

const USAGE_WRITE_INTERVAL_MS = 60_000;

type UsageUpdate = {
  where: { id: string; revokedAt: null; user: { restrictedAt: null }; AND: [
    { OR: [{ expiresAt: null }, { expiresAt: { gt: Date } }] },
    { OR: [{ lastUsedAt: null }, { lastUsedAt: { lte: Date } }] },
  ] };
  data: { lastUsedAt: Date };
};
type UsageDb = { userToken: { updateMany(args: UsageUpdate): Promise<{ count: number }> } };

export function makeRecordTokenUsage(db: UsageDb): TokenUsageRecorder {
  return async (tokenId, at) => {
    await db.userToken.updateMany({
      where: {
        id: tokenId,
        revokedAt: null,
        user: { restrictedAt: null },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] },
          { OR: [{ lastUsedAt: null }, { lastUsedAt: { lte: new Date(at.getTime() - USAGE_WRITE_INTERVAL_MS) } }] },
        ],
      },
      data: { lastUsedAt: at },
    });
  };
}

export async function tryRecordTokenUsage(
  recorder: TokenUsageRecorder | undefined,
  tokenId: string,
  at: Date,
): Promise<void> {
  if (!recorder) return;
  try {
    await recorder(tokenId, at);
  } catch {
    try {
      console.warn("Token usage recording failed");
    } catch {
      return;
    }
  }
}
