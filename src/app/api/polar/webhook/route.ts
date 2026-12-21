import { handlePolarWebhook } from "@/server/billing/api.server";
import { observeOperation } from "@/server/operations/api.server";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 262_144;
const headers = { "Cache-Control": "no-store" };
const STATUS = { applied: 204, ignored: 204, duplicate: 204, rejected: 403, closed: 503 } as const;

export function POST(request: Request): Promise<Response> {
  return observeOperation("polar", request, async () => {
    try {
      const body = await request.text();
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) return new Response(null, { status: 413, headers });
      const outcome = await handlePolarWebhook({ body, headers: Object.fromEntries(request.headers) });
      return new Response(null, { status: STATUS[outcome], headers });
    } catch {
      console.error("polar webhook failed");
      return new Response(null, { status: 500, headers });
    }
  });
}
