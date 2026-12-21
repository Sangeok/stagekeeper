import { runnerRequest } from "@/server/rest/api.server";
import { runnerResponse } from "@/server/rest/api";
import { observeOperation } from "@/server/operations/api.server";

export function POST(request: Request) {
  return observeOperation("runner", request, async () => {
    const body = await request.json().catch(() => null);
    return runnerResponse(await runnerRequest(request.headers.get("authorization"), body));
  });
}
