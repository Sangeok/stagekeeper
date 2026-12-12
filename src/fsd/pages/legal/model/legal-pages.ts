import type { Metadata } from "next";

import { longDate } from "@/fsd/shared/lib/long-date";
import { sitePath } from "@/fsd/shared/routes/site";

export type LegalId = "privacy" | "terms";

export type LegalSection = { heading: string; blocks: (string | string[])[] };

export const EFFECTIVE_DATE = "December 11, 2026";

export function effectiveDate(checkoutOpenedOn: string | null): string {
  return checkoutOpenedOn === null ? EFFECTIVE_DATE : longDate(checkoutOpenedOn);
}

export const LEGAL_PAGES = {
  privacy: {
    path: sitePath("privacy"),
    title: "Privacy Policy",
    description: "What Stagekeeper collects, where it is stored, and how to have it deleted.",
  },
  terms: {
    path: sitePath("terms"),
    title: "Terms of Service",
    description: "The terms for using Stagekeeper, including plans, refunds and governing law.",
  },
} as const satisfies Record<LegalId, { path: string; title: string; description: string }>;

export function legalMetadata(id: LegalId): Metadata {
  const page = LEGAL_PAGES[id];
  return {
    title: { absolute: `${page.title} — Stagekeeper` },
    description: page.description,
    alternates: { canonical: page.path },
    robots: { index: true, follow: true },
  };
}
