import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { prismaOwnerToolDeps, verifyUserToken } from "@/server/mcp/api.server";
import { registerOwnerTools } from "@/server/mcp/api";
import { observeOperation } from "@/server/operations/api.server";

const handler = createMcpHandler((server) => registerOwnerTools(server, prismaOwnerToolDeps), { serverInfo: { name: "harness_owner", version: "0.1.0" } });

const authed = withMcpAuth(handler, verifyUserToken, { required: true });

function observed(request: Request) {
  return observeOperation("mcp_owner", request, () => authed(request));
}

export { observed as GET, observed as POST };
