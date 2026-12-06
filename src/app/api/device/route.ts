import { deviceRequest } from "@/server/rest/api.server";

export function GET(request: Request) {
  return deviceRequest(request.headers.get("authorization"));
}
