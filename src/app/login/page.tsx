import { redirect } from "next/navigation";
import { LoginPage } from "@/fsd/pages/login";
import { auth, signIn } from "@/server/auth/index";
import { ACCOUNT_SETTINGS_PATH, AFTER_SIGN_IN, signInDestination } from "@/server/auth/config.base";
import { siteUrl } from "@/server/public-url";

export default async function Page({ searchParams }: PageProps<"/login">) {
  const session = await auth();
  if (session?.user?.id) redirect(session.user.restricted ? ACCOUNT_SETTINGS_PATH : AFTER_SIGN_IN);
  const { callbackUrl, error } = await searchParams;
  const redirectTo = signInDestination(callbackUrl, siteUrl().origin);
  return (
    <LoginPage
      failed={error !== undefined}
      action={async () => {
        "use server";
        await signIn("github", { redirectTo });
      }}
    />
  );
}
