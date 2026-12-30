import { setTimeout as wait } from "node:timers/promises";
import { createPolarCore } from "@polar-sh/sdk/2026-10";
import { getProducts } from "@polar-sh/sdk/2026-10/services/products";
import { z } from "zod";
import { readBillingSetup } from "./config";
import { productionTarget } from "./evidence-eligibility";
import { evidenceId, PAGE_SIZE, readOrganizationPages, REQUEST_LIMIT, type EvidenceTransport } from "./evidence-source";
import type { SourceConfig } from "./evidence-store";

const providers = {
  sandbox: { origin: "https://sandbox-api.polar.sh", timeout: 120_000, label: "Sandbox" },
  production: { origin: "https://api.polar.sh", timeout: 60_000, label: "Production" },
};
type Provider = keyof typeof providers;
const EVIDENCE_ORIGIN = "https://billing-evidence.invalid";
const REQUEST_TIMEOUT_MS = 5_000;
const SAVE_RESERVE_MS = 10_000;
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

function productionEvidenceConfig() {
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
  return config;
}

export function productionEvidence() {
  const config = productionEvidenceConfig();
  return config ? new PolarEvidenceReader(config, "production") : null;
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

function organizationRead(url: URL, organizationId: string) {
  const params = url.searchParams;
  const page = params.get("page");
  if (url.origin !== EVIDENCE_ORIGIN || params.size !== 4 || params.get("organization_id") !== organizationId
    || params.get("limit") !== String(PAGE_SIZE) || !page || !/^[1-9]\d*$/.test(page) || Number(page) > REQUEST_LIMIT) {
    return false;
  }
  switch (url.pathname) {
    case "/v1/subscriptions/":
      return params.get("sorting") === "-started_at";
    case "/v1/orders/":
    case "/v1/payments/":
    case "/v1/refunds/":
    case "/v1/disputes/":
      return params.get("sorting") === "-created_at";
    default:
      return false;
  }
}

function allowedRead(request: Request, config: EvidenceConfig, origin: string, allowList: typeof memberRead) {
  const url = new URL(request.url);
  if (request.method !== "GET" || request.body || url.username || url.password || url.hash
    || request.headers.get("Polar-Version") !== "2026-10"
    || request.headers.get("Polar-Organization") !== config.organizationId) return false;
  if (url.origin === origin && !url.search) {
    return Object.values(config.products).some(plan => Object.values(plan).some(id => url.pathname === "/v1/products/" + id));
  }
  return allowList(url, config.organizationId);
}

function outboundRequest(request: Request, config: EvidenceConfig, origin: string, remaining: number) {
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, origin);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(Math.min(remaining, REQUEST_TIMEOUT_MS))]);
  return new Request(target, {
    method: "GET", redirect: "error", credentials: "omit", cache: "no-store", signal,
    headers: {
      "Polar-Version": "2026-10",
      "Polar-Organization": config.organizationId,
      Authorization: "Bearer " + config.accessToken,
    },
  });
}

function retryDelay(header: string | null) {
  if (header === null) return 100;
  if (/^\d+$/.test(header)) return Number(header) * 1_000;
  const date = Date.parse(header);
  if (!Number.isFinite(date) || new Date(date).toUTCString() !== header) return NaN;
  return Math.max(0, date - Date.now());
}

class FailedRequest extends Error {
  constructor(label: string, readonly status: number | "timeout" | null, readonly delay = 100) {
    super(label + (status === "timeout" ? " request expired" : " read failed"));
  }
}

async function fetchWithDeadline(request: Request, label: string) {
  const { signal } = request;
  signal.throwIfAborted();
  let abort: () => void;
  const timeout = new Promise<never>((_, reject) => {
    abort = () => reject(new FailedRequest(label, "timeout"));
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    const response = await Promise.race([fetch(request), timeout]);
    const wrongOrigin = response.redirected || (response.url && response.url !== request.url);
    if (response.status !== 200 || wrongOrigin) {
      void response.body?.cancel().catch(() => undefined);
      throw new FailedRequest(label, wrongOrigin ? null : response.status, retryDelay(response.headers.get("Retry-After")));
    }
    const body = await Promise.race([response.text(), timeout]);
    signal.throwIfAborted();
    return new Response(body);
  } finally {
    signal.removeEventListener("abort", abort!);
  }
}

async function verifyProducts(config: EvidenceConfig, provider: Provider, transport: EvidenceTransport) {
  const { accessToken, organizationId, products } = config;
  const sdk = createPolarCore({ environment: provider, accessToken, organizationId });
  sdk.sendRequest = ([url, init]) => transport(new Request(url, init));
  const getProduct = getProducts(sdk);
  for (const plan of [products.pro, products.max]) {
    for (const interval of ["month", "year"] as const) {
      const id = plan[interval];
      const product = await getProduct(id);
      if (product.id !== id || product.organization_id !== organizationId || product.is_recurring !== true
        || product.recurring_interval !== interval || product.recurring_interval_count !== 1) {
        throw new Error(providers[provider].label + " product mismatch");
      }
    }
  }
  return { organizationId, products };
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
    if (remaining <= 0 || this.count >= REQUEST_LIMIT || !allowedRead(request, this.config, origin, memberRead)) {
      throw new Error(label + " read denied");
    }
    const outbound = outboundRequest(request, this.config, origin, remaining);
    this.count++;
    return fetchWithDeadline(outbound, label);
  };

  async verifyProducts(): Promise<SourceConfig> {
    const scope = await verifyProducts(this.config, this.provider, this.transport);
    return { ...scope, transport: this.transport };
  }
}

export type EvidenceReader = PolarEvidenceReader;

export class OrganizationReadFailure extends Error {
  constructor(
    readonly reason: "auth" | "budget" | "invalid" | "unavailable" | "closed",
    readonly requests: number,
    readonly rows?: Record<keyof Awaited<ReturnType<typeof readOrganizationPages>>, number>,
  ) {
    super("Organization billing evidence " + reason);
  }
}

class OrganizationReader {
  private count = 0;
  private readonly deadline = performance.now() + providers.production.timeout;

  constructor(private readonly config: EvidenceConfig) {}

  get scope() {
    const { organizationId, products } = this.config;
    return { organizationId, products };
  }

  get requests() {
    return this.count;
  }

  checkBudget(delay = 0) {
    const remaining = this.deadline - performance.now();
    if (!Number.isSafeInteger(delay) || delay >= remaining) throw new OrganizationReadFailure("budget", this.count);
    return Math.ceil(remaining);
  }

  private readonly transport: EvidenceTransport = async request => {
    const { origin, label } = providers.production;
    if (!allowedRead(request, this.config, origin, organizationRead)) throw new OrganizationReadFailure("invalid", this.count);
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (this.count >= REQUEST_LIMIT) throw new OrganizationReadFailure("budget", this.count);
      const outbound = outboundRequest(request, this.config, origin, this.checkBudget());
      this.count++;
      try {
        return await fetchWithDeadline(outbound, label);
      } catch (error) {
        if (!(error instanceof FailedRequest)) throw new OrganizationReadFailure("unavailable", this.count);
        const { status, delay } = error;
        if (status === 401 || status === 403) throw new OrganizationReadFailure("auth", this.count);
        const retryable = status === "timeout" || status === 429 || (status !== null && status >= 500 && status < 600);
        if (attempt === 3 || !retryable) throw new OrganizationReadFailure("unavailable", this.count);
        this.checkBudget(delay);
        if (this.count >= REQUEST_LIMIT) throw new OrganizationReadFailure("budget", this.count);
        if (delay) await wait(delay);
      }
    }
    throw new OrganizationReadFailure("unavailable", this.count);
  };

  async read(remainingMs: number) {
    if (!Number.isFinite(remainingMs) || remainingMs < providers.production.timeout + SAVE_RESERVE_MS) {
      throw new OrganizationReadFailure("budget", this.count);
    }
    await verifyProducts(this.config, "production", this.transport);
    const signal = AbortSignal.timeout(this.checkBudget());
    return readOrganizationPages(this.config.organizationId, this.transport, signal);
  }
}

export function productionOrganizationReader() {
  const env = process.env;
  if (env.STAGEKEEPER_BILLING_CANDIDATE !== "collect"
    || (env.VERCEL_TARGET_ENV !== undefined && env.VERCEL_TARGET_ENV !== "production")
    || productionTarget()?.mode !== "apply") return null;
  const config = productionEvidenceConfig();
  return config ? new OrganizationReader(config) : null;
}

export class SandboxEvidence extends PolarEvidenceReader {
  constructor(config: EvidenceConfig) {
    super(config, "sandbox");
  }
}
