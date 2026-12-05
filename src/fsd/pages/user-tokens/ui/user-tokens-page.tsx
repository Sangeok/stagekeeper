import type { ReactElement } from "react";
import type { TokenRow } from "@/fsd/entities/project-token";
import { TokenTable } from "@/fsd/entities/project-token/index.server";
import { NewTokenForm, RenameTokenForm, SESSION_APPROVALS_PLAN_NOTE } from "@/fsd/features/manage-user-token";
import type { ActionResult } from "@/fsd/shared/api/result";
import { Button } from "@/fsd/shared/ui/button";
import { Code } from "@/fsd/shared/ui/code";

export type UserTokenRow = TokenRow;

type Props = {
  mcpUrl: string;
  tokens: UserTokenRow[];
  approvals: "switch" | "hidden";
  issue: (label: string, expiresAt: string | null) => Promise<ActionResult<{ token: string }>>;
  revoke: (tokenId: string) => Promise<void>;
  rename: (tokenId: string, label: string) => Promise<ActionResult<null>>;
  setSessionApprovals: (formData: FormData) => Promise<void>;
  at: Date;
};

export function UserTokensPage({ mcpUrl, tokens, approvals, issue, revoke, rename, setSessionApprovals, at }: Props): ReactElement {
  return (
    <main className="mx-auto flex w-full max-w-[800px] flex-col gap-8 px-5 pt-9 pb-14">
      <section className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Tokens</h1>
        <p className="text-sm text-quiet">
          A user token connects every repository you own from one shell. It says who you are, not which project — the
          project comes from <Code className="text-ink">harness.json</Code>&apos;s{" "}
          <Code className="text-ink">project.slug</Code>. You save it once on each machine, and it works until you
          revoke it or its chosen expiry is reached.
        </p>
        <p className="text-sm text-quiet">
          Already connected a repository? Rerun <Code className="text-ink">/harness:init</Code> once there before you use
          this token — an older <Code className="text-ink">harness.json</Code> has no slug, and without one there is
          nothing to name the project with.
        </p>
        <p className="text-sm text-quiet">Create separate tokens for different devices or uses. You can revoke each one independently.</p>
        <p className="text-xs text-quiet">Usage reflects recorded authentication, not task completion.</p>
        <p className="text-sm text-quiet">
          MCP server URL: <Code className="text-ink">{mcpUrl}</Code>
        </p>
      </section>

      <p className="text-sm text-quiet">
        {approvals === "switch"
          ? "Session approvals let your own Claude Code or Codex session open a gate when you ask it to. New tokens start with them on. Turn them off for a token on a machine that should not approve."
          : SESSION_APPROVALS_PLAN_NOTE}
      </p>

      <NewTokenForm issue={issue} mcpUrl={mcpUrl} />

      <TokenTable tokens={tokens} at={at} headingLevel={2} empty="No tokens yet. Issue one above."
        approvals={approvals} setSessionApprovals={setSessionApprovals}
        renderName={(row) => <RenameTokenForm label={row.label} rename={rename.bind(null, row.id)} />}
        renderRevoke={(row) => <form action={revoke.bind(null, row.id)}><Button size="sm" type="submit">Revoke</Button></form>} />
    </main>
  );
}
