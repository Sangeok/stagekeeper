import { deviceRequest } from "@/server/rest/api.server";
import { observeOperation } from "@/server/operations/api.server";

export function GET(request: Request) {
  return observeOperation("device", request, () => deviceRequest(request.headers.get("authorization")));
}
