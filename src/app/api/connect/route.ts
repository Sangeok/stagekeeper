import { connectStartRequest } from "@/server/rest/api.server";
import { observeOperation } from "@/server/operations/api.server";

export function POST(request: Request) {
  return observeOperation("connect", request, () => connectStartRequest(request));
}
