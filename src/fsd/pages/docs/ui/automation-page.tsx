import type { ReactElement } from "react";

import { docsPath } from "@/fsd/shared/routes/docs";
import { LANDING_RECORDING_ANCHORS } from "@/fsd/shared/routes/site";
import { Code, CodeBlock } from "@/fsd/shared/ui/code";

import { ACCEPTANCE_CHECKS, CLAUDE_COMMANDS, PLAN_FACTS } from "../model/docs-facts";
import { DocsFrame } from "./docs-frame";
import { DocsHeading } from "./docs-heading";
import { DocsLink } from "./docs-link";

const fixtureCheck = `import { existsSync } from "node:fs";

const ready = existsSync(".demo-ready");
console.log(ready ? "Verify command passed." : "Local test fixture is missing.");
process.exitCode = ready ? 0 : 1;`;

export function DocsAutomationPage(): ReactElement {
  return (
    <DocsFrame id="automation">
      <section>
        <DocsHeading>Keep the session running</DocsHeading>
        <p>Add work in Stagekeeper&apos;s Backlog tab. Claude Code works in the connected GitHub repository; this workflow does not sync GitHub Issues.</p>
        <p><Code>{CLAUDE_COMMANDS.watch}</Code> runs from the Claude Code conversation you opened. It watches for the next available work and lets the main session continue through steps that do not need you. The server keeps the state; the agents still run on your side.</p>
        <p>The session follows the saved pipeline and its policy. It does not open approval gates or push commits for you. A policy that does not allow commits can leave it waiting for your commit and an explicit continuation.</p>
        <p><DocsLink href={docsPath("getting-started")}>Set up the connection before starting watch</DocsLink>.</p>
      </section>
      <section>
        <DocsHeading>Finding and assigning work are steps</DocsHeading>
        <p><strong>Discover work</strong> looks for backlog candidates with evidence and adds up to three items in a run. Before Assign work, it runs only when the backlog has no eligible item. A pipeline without this step does not look for work.</p>
        <p><strong>Assign work</strong> chooses one eligible backlog item, assigns an agent and puts the item on the board. It follows the Selection policy saved in the pipeline and records why it chose that item. When the evidence is not enough, it waits.</p>
        <p>There is no separate switch for either one. Pro and Max can add, move or remove these steps in the Pipeline tab. You can also put an item on the board yourself from the Backlog tab.</p>
      </section>
      <section>
        <DocsHeading>What pauses the pipeline</DocsHeading>
        <ul>
          <li>An approval gate waits for an action in the Inbox, your own authorized session or, before an item is chosen, the pipeline&apos;s Run panel.</li>
          <li>A commit policy can wait for you to commit the result and continue.</li>
          <li>A failed or blocked implementation check or QA step needs attention before the pipeline proceeds.</li>
          <li>A recorded acceptance failure waits for the owner.</li>
          <li>A run allowance or an unavailable project can prevent new work.</li>
        </ul>
        <p className="mt-4">An item waiting at a gate does not mean every other item is blocked. The session can continue other ready work. <DocsLink href={docsPath("approval-gates")}>Choose where your gates belong</DocsLink>.</p>
      </section>
      <section>
        <DocsHeading>Acceptance needs five checks</DocsHeading>
        <p className="mb-4">A default pipeline, or one chosen for an item type, always includes Accept. A pipeline you start yourself can contain only some of the steps; without Accept it finishes without accepting the item. In the Accept step, the main session reproduces these checks and records their result:</p>
        <ol className="list-decimal space-y-3 pl-5">{ACCEPTANCE_CHECKS.map((check) => <li key={check.number} className="font-medium">{check.name}</li>)}</ol>
        <p className="mt-4">Implemented marks the end of implementation, while the acceptance record confirms the result. A recorded failure pauses acceptance. For an environment problem or missing push, choose <strong>Run acceptance again</strong> on the item page when it can run. For incorrect code, reopen planning or implementation with a note.</p>
        <p>The session waits for that owner action instead of repeatedly running failed acceptance checks.</p>
      </section>
      <section>
        <DocsHeading>Acceptance retry example</DocsHeading>
        <p>In this example, the approved change adds an install section to <Code>README.md</Code>. The project already has a <Code>node verify.mjs</Code> check that needs a local test fixture which is not committed.</p>
        <ol className="list-decimal space-y-3 pl-5">
          <li><strong>Find what failed.</strong> The item is Implemented, but the verify command fails without its fixture. The item records a Verify command failure rather than an acceptance report. Check the item page for the failure reason.</li>
          <li><strong>Fix the environment, then retry.</strong> Restore the fixture and choose <strong>Run acceptance again</strong> on the item page. This lets the session try again; it does not mark the item Accepted.</li>
          <li><strong>Read what passed.</strong> After the checks pass and the session records acceptance, open the report from the item. Compare its linked commit with the planned file change and check the verify result. If the code was wrong rather than the fixture missing, reopen work instead of just retrying.</li>
        </ol>
        <p className="mt-4">These screen recordings show two separate items. Neither is the README example above.</p>
        <ul>
          <li><DocsLink href={`/#${LANDING_RECORDING_ANCHORS.acceptanceRetry}`}>Watch a failed check and retry</DocsLink>. The item shows a Verify command failure, then the owner chooses <strong>Run acceptance again</strong>.</li>
          <li><DocsLink href={`/#${LANDING_RECORDING_ANCHORS.acceptedRecord}`}>Watch an accepted item and its history</DocsLink>. The item shows its completed steps, linked documents, and history.</li>
        </ul>
        <details className="mt-4">
          <summary className="cursor-pointer font-medium">Try the check locally without Stagekeeper</summary>
          <p>In an empty directory, save this as <Code>verify.mjs</Code>. Run <Code>node verify.mjs</Code> once, then create an empty <Code>.demo-ready</Code> file and run it again. It exits with code 1 and then code 0. This reproduces the example command, not an agent run or an acceptance record.</p>
          <CodeBlock>{fixtureCheck}</CodeBlock>
        </details>
      </section>
      <section>
        <DocsHeading>Run limits</DocsHeading>
        <p className="mb-4">A five-hour window starts with your account&apos;s first new agent run. New runs across your projects share the allowance below.</p>
        <div role="region" aria-label="Run limits" tabIndex={0} className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-rule"><th scope="col" className="py-3 pr-4">Plan</th><th scope="col" className="py-3">New runs per five-hour window</th></tr></thead>
            <tbody>
              {PLAN_FACTS.map((plan) => (
                <tr key={plan.id} className="border-b border-rule">
                  <td className="py-3 pr-4">{plan.name}</td>
                  <td className="py-3">{plan.dispatches === Infinity ? "Unlimited" : plan.dispatches}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4">Existing runs can resume or finish after the allowance is used. Ending or failing a run does not refund it. These are agent runs, separate from the server&apos;s request limits.</p>
      </section>
    </DocsFrame>
  );
}
