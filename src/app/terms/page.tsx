import type { ReactElement } from "react";
import { TermsPage, legalMetadata } from "@/fsd/pages/legal";
import { checkoutOpenedOn } from "@/server/billing/api.server";

export const metadata = legalMetadata("terms");

export default function Page(): ReactElement {
  return <TermsPage checkoutOpenedOn={checkoutOpenedOn()} />;
}
