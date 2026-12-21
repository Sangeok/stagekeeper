export type PaidPlan = "pro" | "max";
export type BillingInterval = "month" | "year";
export type BillingConfig = {
  accessToken: string;
  webhookSecret: string;
  server: "sandbox" | "production";
  openedOn: string;
  products: Record<PaidPlan, Record<BillingInterval, string>>;
};
export type BillingSetup = { open: true; config: BillingConfig } | { open: false; partial: boolean };

const NAMES = [
  "POLAR_ACCESS_TOKEN", "POLAR_WEBHOOK_SECRET", "POLAR_SERVER", "POLAR_OPENED_ON",
  "POLAR_PRODUCT_PRO_MONTHLY", "POLAR_PRODUCT_PRO_YEARLY", "POLAR_PRODUCT_MAX_MONTHLY", "POLAR_PRODUCT_MAX_YEARLY",
] as const;
const PRODUCT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MIN_SECRET_LENGTH = 16;

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function readBillingSetup(env: Record<string, string | undefined>): BillingSetup {
  const values = NAMES.map((name) => env[name]?.trim() ?? "");
  const present = values.filter(Boolean).length;
  if (present < NAMES.length) return { open: false, partial: present > 0 };
  const [accessToken, webhookSecret, server, openedOn, proMonth, proYear, maxMonth, maxYear] = values;
  const productIds = [proMonth, proYear, maxMonth, maxYear];
  const valid = accessToken.startsWith("polar_oat_") && webhookSecret.length >= MIN_SECRET_LENGTH
    && (server === "sandbox" || server === "production") && isCalendarDate(openedOn)
    && productIds.every((id) => PRODUCT_ID.test(id)) && new Set(productIds).size === productIds.length;
  if (!valid) return { open: false, partial: true };
  return {
    open: true,
    config: {
      accessToken, webhookSecret, server, openedOn,
      products: { pro: { month: proMonth, year: proYear }, max: { month: maxMonth, year: maxYear } },
    },
  };
}

export function productPlan(config: Pick<BillingConfig, "products">, productId: string): { plan: PaidPlan; interval: BillingInterval } | null {
  for (const plan of ["pro", "max"] as const) {
    for (const interval of ["month", "year"] as const) {
      if (config.products[plan][interval] === productId) return { plan, interval };
    }
  }
  return null;
}
