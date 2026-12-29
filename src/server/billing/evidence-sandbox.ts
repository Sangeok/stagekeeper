import { createPolarCore } from "@polar-sh/sdk/2026-10";
import { getProducts } from "@polar-sh/sdk/2026-10/services/products";
import { z } from "zod";
import { evidenceId, type EvidenceTransport } from "./evidence-source";
import type { SourceConfig } from "./evidence-store";

const SANDBOX_ORIGIN = "https://sandbox-api.polar.sh";
const EVIDENCE_ORIGIN = "https://billing-evidence.invalid";
const REQUEST_LIMIT = 80;
const REQUEST_TIMEOUT_MS = 5_000;
const BATCH_TIMEOUT_MS = 120_000;
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const productIds = z.object({ month: uuid, year: uuid });
const sandboxConfig = z.object({
  accessToken: z.string().regex(/^polar_oat_[a-zA-Z0-9_-]{16,256}$/),
  organizationId: uuid,
  products: z.object({ pro: productIds, max: productIds }),
}).refine(({ organizationId, products }) =>
  new Set([organizationId, ...Object.values(products).flatMap(plan => Object.values(plan))]).size === 5);
type SandboxConfig = z.infer<typeof sandboxConfig>;

export function sandboxCredentials(env: NodeJS.ProcessEnv) {
  return sandboxConfig.safeParse({
    accessToken: env.STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN,
    organizationId: env.STAGEKEEPER_POLAR_SANDBOX_ORGANIZATION_ID,
    products: {
      pro: { month: env.STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_MONTHLY, year: env.STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_YEARLY },
      max: { month: env.STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_MONTHLY, year: env.STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_YEARLY },
    },
  }).data;
}

function memberRead(url: URL, organizationId: string) {
  const params = url.searchParams;
  if (url.origin !== EVIDENCE_ORIGIN || params.getAll("organization_id").length !== 1
    || params.get("organization_id") !== organizationId) return false;
  switch (url.pathname) {
    case "/v1/subscriptions/":
    case "/v1/orders/":
    case "/v1/refunds/":
      return evidenceId.safeParse(params.get("external_customer_id")).success;
    case "/v1/payments/":
      return evidenceId.safeParse(params.get("customer_id")).success;
    case "/v1/disputes/":
      return params.getAll("order_id").length > 0 && params.getAll("order_id").every(id => evidenceId.safeParse(id).success);
    default:
      return false;
  }
}

function allowedRead(request: Request, config: SandboxConfig) {
  const url = new URL(request.url);
  if (request.method !== "GET" || request.body || url.username || url.password || url.hash
    || request.headers.get("Polar-Version") !== "2026-10"
    || request.headers.get("Polar-Organization") !== config.organizationId) return false;
  if (url.origin === SANDBOX_ORIGIN && !url.search) {
    return Object.values(config.products).some(plan => Object.values(plan).some(id => url.pathname === "/v1/products/" + id));
  }
  return memberRead(url, config.organizationId);
}

async function fetchWithDeadline(request: Request) {
  const { signal } = request;
  signal.throwIfAborted();
  let abort: () => void;
  const timeout = new Promise<never>((_, reject) => {
    abort = () => reject(new Error("Sandbox request expired"));
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    const response = await Promise.race([fetch(request), timeout]);
    if (response.status !== 200 || response.redirected || (response.url && response.url !== request.url)) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error("Sandbox read failed");
    }
    const body = await Promise.race([response.text(), timeout]);
    signal.throwIfAborted();
    return new Response(body);
  } finally {
    signal.removeEventListener("abort", abort!);
  }
}

export class SandboxEvidence {
  private readonly deadline = performance.now() + BATCH_TIMEOUT_MS;
  private count = 0;

  constructor(private readonly config: SandboxConfig) {}

  get requests() {
    return this.count;
  }

  private readonly transport: EvidenceTransport = async request => {
    const remaining = Math.ceil(this.deadline - performance.now());
    if (remaining <= 0 || this.count >= REQUEST_LIMIT || !allowedRead(request, this.config)) {
      throw new Error("Sandbox read denied");
    }
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, SANDBOX_ORIGIN);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(Math.min(remaining, REQUEST_TIMEOUT_MS))]);
    const outbound = new Request(target, {
      method: "GET", redirect: "error", credentials: "omit", cache: "no-store", signal,
      headers: {
        "Polar-Version": "2026-10",
        "Polar-Organization": this.config.organizationId,
        Authorization: "Bearer " + this.config.accessToken,
      },
    });
    this.count++;
    return fetchWithDeadline(outbound);
  };

  async verifyProducts(): Promise<SourceConfig> {
    const { accessToken, organizationId, products } = this.config;
    const sdk = createPolarCore({ environment: "sandbox", accessToken, organizationId });
    sdk.sendRequest = ([url, init]) => this.transport(new Request(url, init));
    const getProduct = getProducts(sdk);
    for (const plan of [products.pro, products.max]) {
      for (const interval of ["month", "year"] as const) {
        const id = plan[interval];
        const product = await getProduct(id);
        if (product.id !== id || product.organization_id !== organizationId || product.is_recurring !== true
          || product.recurring_interval !== interval || product.recurring_interval_count !== 1) {
          throw new Error("Sandbox product mismatch");
        }
      }
    }
    return { organizationId, products, transport: this.transport };
  }
}
