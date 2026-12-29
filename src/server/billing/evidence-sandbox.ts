import { createPolarCore } from "@polar-sh/sdk/2026-10";
import { getProducts } from "@polar-sh/sdk/2026-10/services/products";
import { z } from "zod";
import { readBillingSetup } from "./config";
import { evidenceId, type EvidenceTransport } from "./evidence-source";
import type { SourceConfig } from "./evidence-store";

const providers = {
  sandbox: { origin: "https://sandbox-api.polar.sh", timeout: 120_000, label: "Sandbox" },
  production: { origin: "https://api.polar.sh", timeout: 60_000, label: "Production" },
};
type Provider = keyof typeof providers;
const EVIDENCE_ORIGIN = "https://billing-evidence.invalid";
const REQUEST_LIMIT = 80;
const REQUEST_TIMEOUT_MS = 5_000;
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const productIds = z.object({ month: uuid, year: uuid });
const evidenceConfig = z.object({
  accessToken: z.string().regex(/^polar_oat_[a-zA-Z0-9_-]{16,256}$/),
  organizationId: uuid,
  products: z.object({ pro: productIds, max: productIds }),
}).refine(({ organizationId, products }) =>
  new Set([organizationId, ...Object.values(products).flatMap(plan => Object.values(plan))]).size === 5);
type EvidenceConfig = z.infer<typeof evidenceConfig>;

export function sandboxCredentials(env: NodeJS.ProcessEnv) {
  return evidenceConfig.safeParse({
    accessToken: env.STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN,
    organizationId: env.STAGEKEEPER_POLAR_SANDBOX_ORGANIZATION_ID,
    products: {
      pro: { month: env.STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_MONTHLY, year: env.STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_YEARLY },
      max: { month: env.STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_MONTHLY, year: env.STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_YEARLY },
    },
  }).data;
}

export function productionEvidence() {
  const env = process.env;
  if (env.STAGEKEEPER_BILLING_EVIDENCE_MODE !== "apply"
    || Object.keys(env).some(name => name.startsWith("STAGEKEEPER_POLAR_SANDBOX_"))) return null;
  const setup = readBillingSetup(env);
  if (!setup.open || setup.config.server !== "production") return null;
  const config = evidenceConfig.safeParse({
    accessToken: env.STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN,
    organizationId: env.STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID,
    products: setup.config.products,
  }).data;
  if (!config || config.accessToken === setup.config.accessToken) return null;
  return new PolarEvidenceReader(config, "production");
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

function allowedRead(request: Request, config: EvidenceConfig, origin: string) {
  const url = new URL(request.url);
  if (request.method !== "GET" || request.body || url.username || url.password || url.hash
    || request.headers.get("Polar-Version") !== "2026-10"
    || request.headers.get("Polar-Organization") !== config.organizationId) return false;
  if (url.origin === origin && !url.search) {
    return Object.values(config.products).some(plan => Object.values(plan).some(id => url.pathname === "/v1/products/" + id));
  }
  return memberRead(url, config.organizationId);
}

async function fetchWithDeadline(request: Request, label: string) {
  const { signal } = request;
  signal.throwIfAborted();
  let abort: () => void;
  const timeout = new Promise<never>((_, reject) => {
    abort = () => reject(new Error(label + " request expired"));
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    const response = await Promise.race([fetch(request), timeout]);
    if (response.status !== 200 || response.redirected || (response.url && response.url !== request.url)) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(label + " read failed");
    }
    const body = await Promise.race([response.text(), timeout]);
    signal.throwIfAborted();
    return new Response(body);
  } finally {
    signal.removeEventListener("abort", abort!);
  }
}

class PolarEvidenceReader {
  private readonly deadline: number;
  private count = 0;

  constructor(private readonly config: EvidenceConfig, private readonly provider: Provider) {
    this.deadline = performance.now() + providers[provider].timeout;
  }

  get requests() {
    return this.count;
  }

  private readonly transport: EvidenceTransport = async request => {
    const remaining = Math.ceil(this.deadline - performance.now());
    const { origin, label } = providers[this.provider];
    if (remaining <= 0 || this.count >= REQUEST_LIMIT || !allowedRead(request, this.config, origin)) {
      throw new Error(label + " read denied");
    }
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, origin);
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
    return fetchWithDeadline(outbound, label);
  };

  async verifyProducts(): Promise<SourceConfig> {
    const { accessToken, organizationId, products } = this.config;
    const sdk = createPolarCore({ environment: this.provider, accessToken, organizationId });
    sdk.sendRequest = ([url, init]) => this.transport(new Request(url, init));
    const getProduct = getProducts(sdk);
    for (const plan of [products.pro, products.max]) {
      for (const interval of ["month", "year"] as const) {
        const id = plan[interval];
        const product = await getProduct(id);
        if (product.id !== id || product.organization_id !== organizationId || product.is_recurring !== true
          || product.recurring_interval !== interval || product.recurring_interval_count !== 1) {
          throw new Error(providers[this.provider].label + " product mismatch");
        }
      }
    }
    return { organizationId, products, transport: this.transport };
  }
}

export type EvidenceReader = PolarEvidenceReader;

export class SandboxEvidence extends PolarEvidenceReader {
  constructor(config: EvidenceConfig) {
    super(config, "sandbox");
  }
}
