import type { Metadata } from "next";

import { longDate } from "@/fsd/shared/lib/long-date";
import { sitePath } from "@/fsd/shared/routes/site";

export type LegalId = "privacy" | "terms";

export type LegalSection = { heading: string; blocks: (string | string[])[] };

const CHANGED_ON: Record<LegalId, string> = { privacy: "2026-12-23", terms: "2026-12-11" };

export function effectiveDate(id: LegalId, checkoutOpenedOn: string | null): string {
  const changedOn = CHANGED_ON[id];
  return longDate(checkoutOpenedOn !== null && checkoutOpenedOn > changedOn ? checkoutOpenedOn : changedOn);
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
