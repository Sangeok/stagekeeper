import { LoginPage } from "@/fsd/pages/login";
import { signIn } from "@/server/auth/index";
import { signInDestination } from "@/server/auth/config.base";
import { siteUrl } from "@/server/public-url";

export default async function Page({ searchParams }: PageProps<"/login">) {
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
