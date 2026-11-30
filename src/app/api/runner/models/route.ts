import { publishModelCatalog } from "@/server/rest/api.server";

export async function POST(request: Request) {
  return publishModelCatalog(request.headers.get("authorization"), await request.json().catch(() => null));
}
