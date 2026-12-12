import { SUPPORT_EMAIL } from "@/fsd/shared/config/operator";

export const BILLING_NOTE = "Checkout is being built. Plans are set by hand for now.";
export const MANUAL_PLAN_NOTE = `This plan was set by hand and has no subscription. To change it, write to ${SUPPORT_EMAIL}.`;
export const CHECKOUT_NOTE = "You choose monthly or yearly at checkout. Polar handles the payment as the merchant of record.";
export const CONFIRMING_NOTICE = "We are confirming your payment. Refresh in a moment.";
export const UNAVAILABLE_NOTICE = "Couldn't reach the payment service. Try again.";
export const MANAGE_LABEL = "Manage subscription";
export const MANAGE_NOTE = "Cancel, change the card, switch plans and get invoices in the Polar customer portal.";

export function renewsLine(date: string): string {
  return `Renews on ${date}.`;
}

export function endsLine(date: string, planName: string): string {
  return `Ends on ${date}. You keep ${planName} until then.`;
}

export function paymentFailedLine(planName: string): string {
  return `The last payment failed. Update your card to keep ${planName}.`;
}
