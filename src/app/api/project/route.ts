import { projectIdentityFor } from "@/server/rest/api.server";
import { restFailureResponse } from "@/server/rest/api";
import { observeOperation } from "@/server/operations/api.server";

export function GET(request: Request) {
  return observeOperation("projects", request, async () => {
    const project = new URL(request.url).searchParams.get("project");
    const result = await projectIdentityFor(request.headers.get("authorization"), project);
    return result.ok
      ? Response.json({ project: result.project })
      : restFailureResponse(result);
  });
}
