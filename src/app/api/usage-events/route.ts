import { handleUsageEvent } from "@/server/measurement/api.server";

export function POST(request: Request): Promise<Response> {
  return handleUsageEvent(request);
}
