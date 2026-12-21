import { startRepositoryConnection } from "@/server/github/api.server";
import { connectionMutation } from "../../request";
import { observeOperation } from "@/server/operations/api.server";

export function POST(request: Request): Promise<Response> {
  return observeOperation("github", request, () => connectionMutation(request, ({ identity, browser, body }) => startRepositoryConnection({ ...identity, browser, body }), { createBinding: true }));
}
