import type { localUsageTarget } from "./environment";
import { parseUsageEvent, type UsageEvent } from "./events";

const maxBodyBytes = 2048;
const maxRequests = 120;
const rateWindowMs = 60_000;
type Target = NonNullable<ReturnType<typeof localUsageTarget>>;

function response(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

async function readBody(request: Request): Promise<{ status: 400 | 413 } | { input: unknown }> {
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length)) return { status: 400 };
    if (Number(length) > maxBodyBytes) return { status: 413 };
  }
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const encoding = request.headers.get("content-encoding");
  if (contentType !== "application/json" || (encoding !== null && encoding !== "identity")) {
    return { status: 400 };
  }
  const body = request.body;
  if (!body || request.bodyUsed) return { status: 400 };

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = body.getReader();
  } catch {
    return { status: 400 };
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) return { status: 413 };
      text += decoder.decode(value, { stream: true });
    }
    return { input: JSON.parse(text + decoder.decode()) as unknown };
  } catch {
    return { status: 400 };
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function createUsageEventHandler(deps: {
  target: () => Target | null;
  now: () => number;
  store: (database: string, event: UsageEvent, receivedAt: number) => Promise<boolean>;
}) {
  let windowStarted = 0;
  let requests = 0;
  return async function handleUsageEvent(request: Request): Promise<Response> {
    const target = deps.target();
    if (!target) return response(404);
    if (request.headers.get("host") !== target.host || request.headers.get("origin") !== target.origin) return response(403);
    if (new URL(request.url).search) return response(400);

    const now = deps.now();
    if (now - windowStarted >= rateWindowMs || now < windowStarted) {
      windowStarted = now;
      requests = 0;
    }
    if (requests >= maxRequests) return response(429);
    requests++;

    const body = await readBody(request);
    if ("status" in body) return response(body.status);
    const event = parseUsageEvent(body.input, now);
    if (!event) return response(400);
    try {
      return response(await deps.store(target.database, event, now) ? 204 : 404);
    } catch {
      return response(503);
    }
  };
}
