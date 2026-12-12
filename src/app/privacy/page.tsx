import type { ReactElement } from "react";
import { PrivacyPage, legalMetadata } from "@/fsd/pages/legal";
import { checkoutOpenedOn } from "@/server/billing/api.server";

export const metadata = legalMetadata("privacy");

export default function Page(): ReactElement {
  return <PrivacyPage checkoutOpenedOn={checkoutOpenedOn()} />;
}
