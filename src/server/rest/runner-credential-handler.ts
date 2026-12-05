import type { RequestRateFailure, ServerResult } from "@/server/result";
import type { TokenUsageRecorder, UserCredential, UserTokenRecord } from "@/server/tokens/contracts";
import type { RestRateFailure } from "./response";
import { resolveUserScope } from "./scope";

export type RunnerCredentialDeps = {
  findUserTokenByHash(hash: string): Promise<UserTokenRecord | null>;
  recordTokenUsage?: TokenUsageRecorder;
  requestLimit(userId: string): Promise<RequestRateFailure | null>;
  issueRunnerCredential(credential: UserCredential, at: Date): Promise<ServerResult<{ token: string; expiresAt: string }>>;
};

export type RunnerCredentialResult =
  | { ok: true; token: string; expiresAt: string }
  | { ok: false; status: 401 | 403; reason: string; code?: never }
  | RestRateFailure;

export function makeRunnerCredentialRequest(deps: RunnerCredentialDeps): (authorizationHeader: string | null) => Promise<RunnerCredentialResult> {
  return async function runnerCredentialRequest(authorizationHeader) {
    const scope = await resolveUserScope(deps.findUserTokenByHash, authorizationHeader, deps.recordTokenUsage);
    if (!scope.ok) return scope;
    const limited = await deps.requestLimit(scope.userId);
    if (limited) return { ...limited, status: 429 };
    const issued = await deps.issueRunnerCredential(scope, new Date());
    return issued.ok ? { ok: true, ...issued.item } : { ok: false, status: 403, reason: issued.reason };
  };
}
