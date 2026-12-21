import type { Metadata } from "next";
import type { ReactElement } from "react";
import { PRICING_DESCRIPTION, PRICING_TITLE, PricingPage } from "@/fsd/pages/pricing";
import { sitePath } from "@/fsd/shared/routes/site";
import { auth, signIn } from "@/server/auth/index";
import { AFTER_SIGN_IN } from "@/server/auth/config.base";
import { checkoutOpenedOn } from "@/server/billing/api.server";

export const metadata: Metadata = {
  title: { absolute: PRICING_TITLE },
  description: PRICING_DESCRIPTION,
  alternates: { canonical: sitePath("pricing") },
  robots: { index: true, follow: true },
};

export default async function Page(): Promise<ReactElement> {
  const session = await auth();
  return (
    <PricingPage
      signedIn={!!session?.user?.id}
      restricted={session?.user?.restricted}
      checkoutOpen={checkoutOpenedOn() !== null}
      signInAction={async () => {
        "use server";
        await signIn("github", { redirectTo: AFTER_SIGN_IN });
      }}
    />
  );
}
