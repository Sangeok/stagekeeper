import Link from "next/link";
import type { ReactElement } from "react";

const GITHUB_INSTALLATIONS_URL = "https://github.com/settings/installations";
const GITHUB_AUTHORIZATIONS_URL = "https://github.com/settings/apps/authorizations";
const LINK_CLASS = "text-mine hover:brightness-95";

export function AccountDeletedPage({ githubAccessUnconfirmed }: { githubAccessUnconfirmed: boolean }): ReactElement {
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-14">
      <div className="flex w-full max-w-md flex-col gap-4">
        <h1 className="text-heading">Your account was deleted.</h1>
        <p className="text-sm text-quiet">Your account and its records are gone from Stagekeeper.</p>
        <p className="text-sm text-quiet">
          If you installed the Stagekeeper GitHub App, it is still installed on your GitHub account. Remove it in{" "}
          <a href={GITHUB_INSTALLATIONS_URL} className={LINK_CLASS}>your GitHub settings</a>.
        </p>
        {githubAccessUnconfirmed ? (
          <p className="text-sm text-risk">
            Stagekeeper could not confirm that GitHub revoked its access. Revoke it under{" "}
            <a href={GITHUB_AUTHORIZATIONS_URL} className={LINK_CLASS}>Authorized GitHub Apps</a>.
          </p>
        ) : null}
        <p className="text-sm text-quiet">
          Each computer you connected keeps its local settings. Delete them there if you no longer need them.
        </p>
        <p>
          <Link href="/" className={`text-sm ${LINK_CLASS}`}>Back to Stagekeeper home</Link>
        </p>
      </div>
    </main>
  );
}
