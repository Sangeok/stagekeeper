import { OPERATOR, SUPPORT_EMAIL } from "@/fsd/shared/config/operator";

import type { LegalSection } from "./legal-pages";

export const GOVERNING_LAW =
  "These terms are governed by the laws of the Republic of Korea. Any dispute will be handled by the courts of the Republic of Korea. This does not take away consumer protections you are entitled to under the law of the country where you live.";

export const REFUND_TERMS =
  "If you ask within 14 days of a charge, that charge is refunded in full. After 14 days a charge is not refunded.";

const PAYMENT_BEFORE_CHECKOUT =
  "Paid plans can be bought once checkout opens. Payments are then processed by Polar as the merchant of record, and your purchase is also subject to Polar's terms. A subscription renews each month or each year until you cancel it.";

const PAYMENT_WITH_CHECKOUT = [
  "Paid plans are bought on the Plan page. Payments are processed by Polar as the merchant of record, and your purchase is also subject to Polar's terms. A subscription renews each month or each year until you cancel it.",
  "You cancel, change the card, switch plans and get invoices under Manage subscription on the Plan page. When a renewal payment fails, the plan stays active while the payment is retried, and ends if it is not paid.",
  "Deleting your account ends a paid subscription at once. The rest of the paid period is not refunded.",
];

export function termsSections(checkoutOpen: boolean): LegalSection[] {
  return [
  {
    heading: "The service and who provides it",
    blocks: [
      `Stagekeeper is a web service and a plugin that move work through a development pipeline and keep its records. It is provided by ${OPERATOR}. By using Stagekeeper you agree to these terms.`,
    ],
  },
  {
    heading: "Your account",
    blocks: [
      "You sign in with a GitHub account. You are responsible for what happens under your account and on the computers you connect. Disconnect a computer you no longer use.",
    ],
  },
  {
    heading: "Your coding client and your subscription",
    blocks: [
      "Agents run in Claude Code on your computer, under your own Claude subscription. Stagekeeper does not provide, bill for or resell Claude usage, and it does not receive your Claude credentials.",
      "Your use of Claude Code and GitHub stays subject to their own terms, and you are responsible for following them.",
      "Agents change code in your repository. You are responsible for reviewing and accepting those changes.",
    ],
  },
  {
    heading: "What you may not do",
    blocks: [
      [
        "Break the law or the rights of others.",
        "Access another person's account, projects or computers without permission.",
        "Disrupt the service, get around its plan limits, or probe it for weaknesses without written permission.",
        "Resell the service or offer it to others as your own.",
      ],
    ],
  },
  {
    heading: "Your content",
    blocks: [
      "Your repositories, backlog items, plans and reports stay yours. You allow Stagekeeper to store and show the records it needs to provide the service to you.",
    ],
  },
  {
    heading: "Plans and payment",
    blocks: [
      "The plans, their limits and their prices are listed on the Pricing page. Prices can change; a change applies to your subscription from its next renewal, after notice.",
      ...(checkoutOpen ? PAYMENT_WITH_CHECKOUT : [PAYMENT_BEFORE_CHECKOUT]),
      "You can cancel at any time. Your plan stays active until the end of the period you paid for.",
      `${REFUND_TERMS} To ask, write to ${SUPPORT_EMAIL}.`,
    ],
  },
  {
    heading: "Changes, suspension and ending",
    blocks: [
      "The service can change, and features can be added or removed. An account that breaks these terms can be suspended or closed. You can stop using Stagekeeper at any time and ask for your account to be deleted, as the Privacy Policy describes.",
    ],
  },
  {
    heading: "No warranty and limited liability",
    blocks: [
      "Stagekeeper is provided as it is, without warranties of any kind, to the extent the law allows. It is not responsible for the code agents write, for changes made in your repository, or for the services of Anthropic, GitHub or other companies.",
      "To the extent the law allows, the total liability for any claim about the service is limited to the amount you paid for it in the 12 months before the claim, or 50 US dollars if that is more.",
    ],
  },
  {
    heading: "Governing law",
    blocks: [GOVERNING_LAW],
  },
  {
    heading: "Changes to these terms and contact",
    blocks: [
      `Changes are published on this page with a new effective date. If you keep using Stagekeeper after a change takes effect, you accept it. Questions: ${SUPPORT_EMAIL}.`,
    ],
  },
  ];
}
