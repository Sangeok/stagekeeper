import type { Metadata } from "next";
import { AccountDeletedPage } from "@/fsd/pages/account-deleted";
import { GITHUB_ACCESS_PARAM, GITHUB_ACCESS_UNCONFIRMED } from "@/fsd/shared/routes/account";

export const metadata: Metadata = { title: "Account deleted", robots: { index: false, follow: false } };

export default async function Page({ searchParams }: PageProps<"/account-deleted">) {
  const params = await searchParams;
  return <AccountDeletedPage githubAccessUnconfirmed={params[GITHUB_ACCESS_PARAM] === GITHUB_ACCESS_UNCONFIRMED} />;
}
