import type { ReactElement } from "react";
import { DeleteAccountForm } from "@/fsd/features/delete-account";
import type { ActionResult } from "@/fsd/shared/api/result";
import { Button } from "@/fsd/shared/ui/button";
import { Code } from "@/fsd/shared/ui/code";
import { SUPPORT_EMAIL } from "@/fsd/shared/config/operator";
import { DELETED_WITH_ACCOUNT, inProgressNote, refundFirstNote, subscriptionEndNote } from "../model/copy";

type Props = {
  login: string;
  restricted?: boolean;
  inProgress: number;
  subscription: string | null;
  signOut: () => Promise<void>;
  deleteAccount: (confirmation: string) => Promise<ActionResult<never>>;
};

export function AccountSettingsPage({ login, restricted = false, inProgress, subscription, signOut, deleteAccount }: Props): ReactElement {
  return (
    <main className="mx-auto flex w-full max-w-app flex-col gap-8 px-5 pt-9 pb-14">
      <section className="flex flex-col gap-1">
        <h1 className="text-heading">Account</h1>
        <p className="text-sm text-quiet">
          Signed in with GitHub as <Code className="text-ink">{login}</Code>.
        </p>
      </section>

      {restricted ? (
        <section className="flex flex-col gap-1" aria-labelledby="restricted-access">
          <h2 id="restricted-access" className="font-medium">Account access restricted</h2>
          <p className="text-sm text-quiet">You can still manage your plan, sign out, or delete your account. For help, contact {SUPPORT_EMAIL}.</p>
        </section>
      ) : null}

      <section className="flex flex-col items-start gap-2">
        <h2 className="font-medium">Sign out</h2>
        <p className="text-sm text-quiet">Ends the session in this browser.{restricted ? "" : " Connected devices keep working."}</p>
        <form action={signOut}>
          <Button type="submit">Sign out</Button>
        </form>
      </section>

      <section className="flex flex-col gap-3 border-t border-rule pt-8">
        <h2 className="font-medium">Delete account</h2>
        <p className="text-sm text-quiet">
          Deleting your account removes it and everything stored with it. This takes effect at once and cannot be undone.
        </p>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-quiet">
          {DELETED_WITH_ACCOUNT.map((line) => <li key={line}>{line}</li>)}
        </ul>
        <p className="text-sm text-quiet">Your repositories and the files in them are yours and are not changed.</p>
        {subscription ? (
          <p className="text-sm text-risk">
            {subscriptionEndNote(subscription)} <span className="text-quiet">{refundFirstNote(SUPPORT_EMAIL)}</span>
          </p>
        ) : null}
        {inProgress > 0 ? <p className="text-sm text-risk">{inProgressNote(inProgress)}</p> : null}
        <DeleteAccountForm login={login} deleteAccount={deleteAccount} />
      </section>
    </main>
  );
}
