import type { ReactElement } from "react";

import { docsPath } from "@/fsd/shared/routes/docs";
import { Code } from "@/fsd/shared/ui/code";

import { DocsFrame } from "./docs-frame";
import { DocsHeading } from "./docs-heading";
import { DocsLink } from "./docs-link";

export function DocsSecurityPage(): ReactElement {
  return (
    <DocsFrame id="security">
      <section>
        <DocsHeading>One connection for each computer</DocsHeading>
        <p>Each computer connects to Stagekeeper once, through your browser. The setup shows a short code in the terminal and opens Stagekeeper; you sign in with GitHub, enter the code shown in your terminal, check the computer&apos;s name and operating system, and choose <strong>Allow</strong>. The link never carries the code, so a link someone sends you cannot connect their computer to your account. A request ends after 10 minutes.</p>
        <p>The connection says who you are, not which project, and it works for every repository you own. The plugin supplies the project from <Code>harness.json</Code> on each request, and the server checks that you own it.</p>
      </section>
      <section>
        <DocsHeading>Keep approval permissions separate</DocsHeading>
        <p>Agent tools connect to <Code>/api/mcp</Code>, which has no gate approval or pipeline settings tool. Gate approvals use the separate <Code>/api/mcp/owner</Code> connection, so allowing the agent tools does not allow approvals. For each approval, the server rechecks ownership, project availability, the computer&apos;s session approvals, plan, and the gate&apos;s current entry.</p>
        <p>Session approvals are a switch on each device in Settings → Connected devices, on Pro and Max. New devices start with them on. With them off, Stagekeeper refuses approvals from sessions on that computer; you can still approve in the project&apos;s Inbox. Your session approves only when you ask it to in that conversation, and your coding client asks for permission each time.</p>
        <p>The background runner and the sessions it starts cannot approve gates. They use a separate credential that cannot approve and ends when you disconnect that computer.</p>
        <p>A connected computer does not get the web&apos;s other actions: send back, hold, reopen, discard, backlog editing, and device management remain on the web.</p>
        <p><DocsLink href={docsPath("approval-gates")}>Read the extra conditions for session approvals</DocsLink>.</p>
      </section>
      <section>
        <DocsHeading>Where the connection is saved, and how it ends</DocsHeading>
        <p>Stagekeeper stores a hash of the connection secret, not its value. The setup saves the value for your user account on that computer and never prints it in the terminal or the chat. Programs that run as your user on that computer can read it, as with any saved credential. Do not paste it into a chat or commit it to the repository.</p>
        <p>A connection has no expiry. Restarting a terminal or your computer does not end it.</p>
        <p>Disconnect a computer in Settings → Connected devices when you no longer use it. A disconnected computer is refused on its next request; run the setup there again to connect it. Old records stay in the history; disconnecting does not erase the work they recorded.</p>
      </section>
      <section>
        <DocsHeading>State here, files in your repository</DocsHeading>
        <p>Stagekeeper keeps pipeline state, approvals, and references to plans and reports. Your code, plans, and reports stay committed in your Git repository.</p>
        <p>Your Claude Code session runs the agents. Stagekeeper coordinates their next step and records the evidence; it does not run your agents for you. <DocsLink href={docsPath("getting-started")}>Connect your repository</DocsLink> or <DocsLink href={docsPath("automation")}>read how automation continues</DocsLink>.</p>
      </section>
    </DocsFrame>
  );
}
