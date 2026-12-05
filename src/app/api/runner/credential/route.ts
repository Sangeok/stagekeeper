import { runnerCredentialRequest } from "@/server/rest/api.server";
import { restFailureResponse } from "@/server/rest/api";

export async function POST(request: Request) {
  const result = await runnerCredentialRequest(request.headers.get("authorization"));
  return result.ok ? Response.json({ token: result.token, expiresAt: result.expiresAt }) : restFailureResponse(result);
}
