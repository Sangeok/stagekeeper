import type { ReactElement } from "react";

import { Button } from "@/fsd/shared/ui/button";

export function LoginPage({ action, failed }: { action: () => Promise<void>; failed: boolean }): ReactElement {
  return (
    <main className="flex min-h-screen items-center justify-center px-5">
      <form action={action} data-usage-action="sign_in" className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <h1 className="text-display text-balance">Stagekeeper</h1>
        <p className="text-sm text-quiet">Sign in with GitHub to continue.</p>
        {failed ? <p role="alert" className="text-sm text-risk">Sign-in didn&apos;t finish. Try again.</p> : null}
        <Button variant="mine" type="submit" className="w-full">
          Continue with GitHub
        </Button>
      </form>
    </main>
  );
}
