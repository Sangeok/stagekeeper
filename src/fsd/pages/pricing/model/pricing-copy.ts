import type { Plan } from "@harness/shared/plans/limits.mjs";

import { SUPPORT_EMAIL } from "@/fsd/shared/config/operator";

export const PRICING_TITLE = "Pricing — Stagekeeper";

export const PRICING_DESCRIPTION =
  "Stagekeeper plans and prices: Free, Pro at $12 per month and Max at $29 per month. Claude usage runs on your own subscription.";

export const PRICING_INTRO =
  "Claude usage is not included in your Stagekeeper plan. Agents run in Claude Code on your computer using your own Claude subscription. Your Stagekeeper plan sets your project and run limits and what you can edit in the pipeline.";

export const PLAN_SUMMARIES: Readonly<Record<Plan, string>> = {
  free: "One project on the default pipeline.",
  pro: "Five projects, pipeline editing, plan and implementation verification, and the background runner.",
  max: "Everything in Pro, with no limit on projects, workspaces or runs.",
};

export const UNAVAILABLE_LABEL = "Available soon";

export const PRICE_NOTE = "Prices are in US dollars and do not include tax.";

type PricingQuestion = { question: string; answer: string };

const BEFORE_CHECKOUT: PricingQuestion = {
  question: "When can I buy Pro or Max?",
  answer: "Checkout is not open yet. When it opens, Polar handles the payment as the merchant of record.",
};

const WITH_CHECKOUT: PricingQuestion = {
  question: "How do I pay?",
  answer: "Sign in and choose a plan on the Plan page. Polar handles the payment as the merchant of record, and your card details do not reach Stagekeeper.",
};

export function pricingQuestions(checkoutOpen: boolean): PricingQuestion[] {
  return [
  {
    question: "Is Claude usage included?",
    answer: "No. Agents run in Claude Code on your computer and use your own Claude subscription. Stagekeeper does not bill for Claude usage or resell it.",
  },
  checkoutOpen ? WITH_CHECKOUT : BEFORE_CHECKOUT,
  {
    question: "Can I cancel?",
    answer: "Yes, at any time. Your plan stays active until the end of the period you paid for.",
  },
  {
    question: "Can I get a refund?",
    answer: `Yes. Ask within 14 days of a charge for a full refund. Write to ${SUPPORT_EMAIL}.`,
  },
  ];
}
