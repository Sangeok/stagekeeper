import { publishModelCatalog } from "@/server/rest/api.server";
import { observeOperation } from "@/server/operations/api.server";

export function POST(request: Request) {
  return observeOperation("runner", request, async () => {
    return publishModelCatalog(request.headers.get("authorization"), await request.json().catch(() => null));
  });
}
