import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { prismaToolDeps, verifyUserToken } from "@/server/mcp/api.server";
import { registerTools } from "@/server/mcp/api";
import { observeOperation } from "@/server/operations/api.server";

const handler = createMcpHandler((server) => registerTools(server, prismaToolDeps), { serverInfo: { name: "harness", version: "0.1.0" } });

const authed = withMcpAuth(handler, verifyUserToken, { required: true });

function observed(request: Request) {
  return observeOperation("mcp", request, () => authed(request));
}

export { observed as GET, observed as POST };
