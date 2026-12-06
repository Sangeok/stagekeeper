import { connectReceiveRequest } from "@/server/rest/api.server";

export function POST(request: Request) {
  return connectReceiveRequest(request);
}
