import { auth } from "@/server/auth/index";
import { serviceGuidanceResponse } from "@/server/operations/api.server";

export function GET(request: Request): Promise<Response> {
  return serviceGuidanceResponse(request, async () => (await auth())?.user ?? null);
}
