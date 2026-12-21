import { listAuthorizedRepositories } from "@/server/github/api.server";
import { jsonResult, requestIdentity, unavailable } from "../request";
import { observeOperation } from "@/server/operations/api.server";

export function GET(request: Request): Promise<Response> {
  return observeOperation("github", request, async () => {
    try {
      const identity = await requestIdentity(request);
      if (identity instanceof Response) return identity;
      return jsonResult(await listAuthorizedRepositories(identity.userId, new URL(request.url).searchParams.get("cursor")));
    } catch { return unavailable(); }
  });
}
