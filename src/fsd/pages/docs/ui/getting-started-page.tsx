import type { ReactElement } from "react";

import { docsPath } from "@/fsd/shared/routes/docs";
import { projectsPath } from "@/fsd/shared/routes/projects";
import { CodeBlock } from "@/fsd/shared/ui/code";
import { CopyButton } from "@/fsd/shared/ui/copy-button";

import { CLAUDE_COMMANDS, INSTALL_COMMANDS } from "../model/docs-facts";
import { DocsFrame } from "./docs-frame";
import { DocsHeading } from "./docs-heading";
import { DocsLink } from "./docs-link";

function Command({ text, installCommand }: { text: string; installCommand?: boolean }): ReactElement {
  return <div className="my-3 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2"><CodeBlock className="whitespace-pre-wrap break-words text-sm leading-6">{text}</CodeBlock><CopyButton text={text} installCommand={installCommand} /></div>;
}

export function DocsGettingStartedPage(): ReactElement {
  return (
    <DocsFrame id="getting-started">
      <section>
        <DocsHeading>1. Connect a repository</DocsHeading>
        <p><DocsLink href={projectsPath()} prefetch={false}>Open Stagekeeper</DocsLink> and sign in with GitHub. On Projects, choose <strong>New project</strong>, select or paste the GitHub repository, and check its branch and display name.</p>
      </section>
      <section>
        <DocsHeading>2. Install the plugin</DocsHeading>
        <p>Install Claude Code and make sure Node.js is on your path. Then run these commands in your terminal, in this order, to install the Stagekeeper plugin from source.</p>
        {INSTALL_COMMANDS.map((command) => <Command key={command} text={command} installCommand />)}
      </section>
      <section>
        <DocsHeading>3. Connect Claude Code</DocsHeading>
        <p>Change to the repository directory and start Claude Code. Enter this in the <strong>Claude Code prompt</strong>, not the terminal:</p>
        <Command text={CLAUDE_COMMANDS.init} />
        <p>The setup reads the repository, prepares its configuration and agent instructions, and shows the changes before writing.</p>
        <p>If this computer is not connected yet, the setup shows a short code in the terminal and opens Stagekeeper in your browser. Sign in if asked, enter the code shown in your terminal, check the computer&apos;s name, and choose <strong>Allow</strong>. The setup saves the connection on this computer, so you never copy a secret.</p>
        <p>Follow the setup&apos;s restart and connection checks before continuing. If the repository is already connected, rerun setup to preserve its settings and repair missing connection details.</p>
      </section>
      <section>
        <DocsHeading>4. Add an item and continue</DocsHeading>
        <p>On the project&apos;s Backlog tab, add an item with enough detail for the dev agent to act on it. In your connected Claude Code session, enter:</p>
        <Command text={CLAUDE_COMMANDS.watch} />
        <p>Follow the session&apos;s prompts to choose its policy. Keep that session open while it runs. With the default gates, the Inbox waits for you before planning and implementation; open the gate there, then continue in Claude Code.</p>
        <p>A gate is one reason to wait. A commit that needs you, a recorded acceptance failure, or an execution limit can also pause progress. <DocsLink href={docsPath("automation")}>Read what runs automatically and what waits for you</DocsLink>.</p>
      </section>
      <section>
        <DocsHeading>Return to the same connection</DocsHeading>
        <p>Restarting a terminal or your computer does not end the connection. Each connected computer appears in Settings → Connected devices, where you can rename or disconnect it. After you disconnect a computer, run the setup there again to connect it.</p>
        <p>One connected computer works for every repository you own. On Pro and Max, your session can also open gates while that computer&apos;s session approvals are on. <DocsLink href={docsPath("security")}>Read how device connections and session approvals work</DocsLink>.</p>
      </section>
    </DocsFrame>
  );
}
