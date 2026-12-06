import { connectStartRequest } from "@/server/rest/api.server";

export function POST(request: Request) {
  return connectStartRequest(request);
}
