import { runnerCredentialRequest } from "@/server/rest/api.server";
import { restFailureResponse } from "@/server/rest/api";
import { observeOperation } from "@/server/operations/api.server";

export function POST(request: Request) {
  return observeOperation("runner", request, async () => {
    const result = await runnerCredentialRequest(request.headers.get("authorization"));
    return result.ok ? Response.json({ token: result.token, expiresAt: result.expiresAt }) : restFailureResponse(result);
  });
}
