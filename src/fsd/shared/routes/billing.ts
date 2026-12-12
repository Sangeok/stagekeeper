const BILLING_PATH = "/billing";
export const BILLING_NOTICE_PARAM = "notice";
export const BILLING_UNAVAILABLE = "unavailable";
export const CHECKOUT_RETURN_PARAM = "checkout_id";

export function billingPath(): string {
  return BILLING_PATH;
}

export function billingUnavailablePath(): string {
  return `${BILLING_PATH}?${BILLING_NOTICE_PARAM}=${BILLING_UNAVAILABLE}`;
}
