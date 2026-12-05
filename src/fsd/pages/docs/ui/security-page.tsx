import Link from "next/link";
import type { ReactElement } from "react";

import { docsPath } from "@/fsd/shared/routes/docs";
import { Code } from "@/fsd/shared/ui/code";

import { DocsFrame } from "./docs-frame";

export function DocsSecurityPage(): ReactElement {
  return (
    <DocsFrame id="security">
      <section>
        <h2>One token for your repositories</h2>
        <p>A Stagekeeper token (<Code>hu_</Code>) says who you are, not which project. Create it in Settings → Tokens and save it once on each machine; it connects every repository you own. The plugin supplies the project from <Code>harness.json</Code> on each request, and the server checks that you own it.</p>
        <p>Create separate tokens for different devices or uses, so you can revoke each one independently.</p>
      </section>
      <section>
        <h2>Keep approval permissions separate</h2>
        <p>Agent tools connect to <Code>/api/mcp</Code>, which has no gate approval or pipeline settings tool. Gate approvals use the separate <Code>/api/mcp/owner</Code> connection, so allowing the agent tools does not allow approvals. For each approval, the server rechecks ownership, project availability, the token&apos;s session approvals, plan, and the gate&apos;s current entry.</p>
        <p>Session approvals are a switch on each token in Settings → Tokens, on Pro and Max. New tokens start with them on; turn them off for a machine that should not approve. Your session approves only when you ask it to in that conversation, and your coding client asks for permission each time.</p>
        <p>The background runner and the sessions it starts cannot approve gates. They use a separate credential that cannot approve and ends when you revoke your token.</p>
        <p>A token does not grant the web&apos;s other actions: send back, hold, reopen, discard, backlog editing, and token management remain on the web.</p>
        <p><Link href={docsPath("approval-gates")}>Read the extra conditions for session approvals</Link>.</p>
      </section>
      <section>
        <h2>Save, expire, and revoke</h2>
        <p>Stagekeeper stores a hash of a token, not its original value. The value is shown once when created. Save it on your machine as the token screen describes. Do not paste the value into a chat or commit it to the repository.</p>
        <p>A token can have an expiry, or no expiry. Restarting a terminal does not expire a token; losing a shell variable does not revoke it. Reuse the same saved value while it is active.</p>
        <p>Revoke an individual token when it is no longer needed. Expired or revoked tokens are refused on subsequent authentication. Their old records stay in the history; ending a token does not erase the work it recorded.</p>
      </section>
      <section>
        <h2>State here, files in your repository</h2>
        <p>Stagekeeper keeps pipeline state, approvals, and references to plans and reports. Your code, plans, and reports stay committed in your Git repository.</p>
        <p>Your Claude Code session runs the agents. Stagekeeper coordinates their next step and records the evidence; it does not run your agents for you. <Link href={docsPath("getting-started")}>Connect your repository</Link> or <Link href={docsPath("automation")}>read how automation continues</Link>.</p>
      </section>
    </DocsFrame>
  );
}
