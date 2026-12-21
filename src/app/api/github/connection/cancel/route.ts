import { cancelRepositoryConnection } from "@/server/github/api.server";
import { connectionMutation } from "../../request";
import { observeOperation } from "@/server/operations/api.server";

export function POST(request: Request): Promise<Response> {
  return observeOperation("github", request, () => connectionMutation(request, ({ identity, browser, body }) => cancelRepositoryConnection(identity.userId, browser, body), {}));
}
