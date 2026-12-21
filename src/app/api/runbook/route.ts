import { MODEL_ROUTING_PROTOCOL } from "@harness/shared/execution/model-selection.mjs";
import { modelRoutingEnabled } from "@/server/pipeline/api";
import { recordRunbook } from "@/server/rest/api.server";
import { restFailureResponse } from "@/server/rest/api";
import { observeOperation } from "@/server/operations/api.server";

export function POST(request: Request) {
  return observeOperation("runbook", request, async () => {
    const body = await request.json().catch(() => null);
    const result = await recordRunbook(request.headers.get("authorization"), body);
    return result.ok ? Response.json({ ok: true }, { headers: modelRoutingEnabled() ? { "X-Stagekeeper-Model-Routing": MODEL_ROUTING_PROTOCOL } : undefined }) : restFailureResponse(result);
  });
}
