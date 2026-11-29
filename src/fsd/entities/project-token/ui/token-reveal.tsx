"use client";

import Link from "next/link";
import { useState } from "react";
import { CLIENTS, clientRuntime, parseClient } from "@harness/shared/execution/client-runtime.mjs";

import { cn } from "@/fsd/shared/lib/class-name";
import { installCommands } from "@/fsd/shared/config/plugin-install";
import { userTokensPath } from "@/fsd/shared/routes/user-tokens";
import { Card } from "@/fsd/shared/ui/card";
import { Code, CodeBlock } from "@/fsd/shared/ui/code";
import { CopyButton } from "@/fsd/shared/ui/copy-button";
import { RuntimeClientChoice } from "@/fsd/shared/ui/runtime-client-choice";
import { type ConnectCommand, connectCommands, codexInstallCommands, profileLine, saveCommands, tokenKind } from "../model/connect-command";

type RuntimeClient = NonNullable<Parameters<typeof clientRuntime>[0]>;
const OPTIONS = CLIENTS.map(parseClient).map(value => ({ value, label: value === "claude" ? "Claude Code" : "Codex" }));

export function TokenReveal({ token, mcpUrl }: { token: string; mcpUrl: string }) {
  return <TokenRevealContent key={`${token}:${mcpUrl}`} token={token} mcpUrl={mcpUrl} />;
}

function TokenRevealContent({ token, mcpUrl }: { token: string; mcpUrl: string }) {
  const [client, setClient] = useState<RuntimeClient>("claude");
  return <TokenRevealView token={token} mcpUrl={mcpUrl} client={client} onClientChange={setClient} />;
}

export function TokenRevealView({ token, mcpUrl, client, onClientChange }: { token: string; mcpUrl: string; client: RuntimeClient; onClientChange: (client: RuntimeClient) => void }) {
  const isUserToken = tokenKind(token) === "user";
  const clientName = client === "claude" ? "Claude Code" : "Codex";
  const initCommand = clientRuntime(client).init_command;
  return (
    <Card className="gap-4">
      <RuntimeClientChoice value={client} options={OPTIONS} onChange={onClientChange} />
      <p className="text-sm text-quiet">This is the only time the token is shown. Stagekeeper stores a hash, not the token.</p>
      <p className="text-xs text-quiet">This token stays valid until you revoke it or its chosen expiry is reached. Restarting a terminal or {clientName} does not expire it.</p>
      <p className="text-xs text-quiet">Save the token in a secure secret store if you want to reuse it. Do not paste it into a chat or commit it to your repository.</p>
      <p className="text-xs text-quiet">If you did not save the token, issue a new one and revoke the old token when you no longer use it.</p>

      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <CodeBlock className="break-all whitespace-pre-wrap text-sm leading-5">{token}</CodeBlock>
        <CopyButton text={token} size="md" />
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">1. Install the Stagekeeper plugin in {clientName}</p>
        <p className="text-xs text-quiet">
          {client === "codex"
            ? <>If you have a Stagekeeper bundle for Windows or macOS, unpack it. Run both commands from the folder containing <Code>.claude-plugin/marketplace.json</Code>.</>
            : <><Code>{initCommand}</Code> comes from the plugin. Install it once — it stays available in every repository.</>}
        </p>
        {(client === "claude" ? installCommands : codexInstallCommands).map((command) => (
          <div key={command} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <CodeBlock className="truncate">{command}</CodeBlock>
            <CopyButton text={command} />
          </div>
        ))}
        <p className="text-xs text-quiet">
          Already installed? <Code>{client === "claude" ? "claude plugin list" : "codex plugin list"}</Code> shows <Code>harness</Code>.
        </p>
      </div>

      {isUserToken ? <SaveUserToken token={token} clientName={clientName} /> : <SetProjectToken token={token} clientName={clientName} />}

      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">3. Start {clientName} in this repository</p>
        <p className="text-xs text-quiet">
          {isUserToken
            ? `Change to the repository directory and start ${clientName}.`
            : `From the same terminal, change to the repository directory and start ${clientName}.`}
        </p>
        <CodeBlock>{client}</CodeBlock>
      </div>

      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">4. Enter this in the {clientName} prompt</p>
        <CodeBlock>{initCommand}</CodeBlock>
        <p className="text-xs text-quiet">
          {client === "claude" ? "This is a Claude Code slash command, not a terminal command. It connects the repository and tells you when to restart Claude Code." : "This connects the repository and checks the runtime. Then ask Codex to start the Stagekeeper pipeline or continue an item by key."}
        </p>
        <p className="text-xs text-quiet">
          If it asks for the server address, give it this: <Code>{mcpUrl}</Code>
        </p>
      </div>
    </Card>
  );
}

function SetProjectToken({ token, clientName }: { token: string; clientName: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">2. Set the token in the terminal that will start {clientName}</p>
      <p className="text-xs text-quiet">
        {clientName} reads this environment variable when it starts. A repository <Code>.env</Code> file is not loaded for
        this connection. The MCP registration stores only a <Code>{"${HARNESS_TOKEN}"}</Code> reference, never the value.
      </p>
      {connectCommands(token).map((entry) => (
        <CommandRow key={entry.kind} entry={entry} />
      ))}
      <p className="text-xs text-quiet">
        This environment variable lasts only in this terminal. In a new terminal, set the same token again from your secure storage before starting {clientName}.
      </p>
      <p className="text-xs text-quiet">
        For your own machine across multiple projects, use a{" "}
        <Link href={userTokensPath()} className="underline underline-offset-2">
          user token
        </Link>{" "}
        to set one once for every repository.
      </p>
    </div>
  );
}

function SaveUserToken({ token, clientName }: { token: string; clientName: string }) {
  const line = profileLine(token);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">2. Save the token once for this machine</p>
      <p className="text-xs text-quiet">
        Copy the command for your shell and run it. When it asks, copy the token above and paste it, then press Enter.
        The token stays hidden as you paste.
      </p>
      <p className="text-xs text-quiet">
        The token is saved to your user environment variables as plain text, so every new terminal has it. It stays out
        of your shell history. The MCP registration stores only a <Code>{"${HARNESS_TOKEN}"}</Code> reference, never the
        value. A repository <Code>.env</Code> file is not loaded for this connection.
      </p>
      <p className="text-xs text-quiet">
        It works until you revoke it — you don&apos;t need a new token when you restart {clientName} or your computer.
      </p>
      {saveCommands().map((entry) => (
        <CommandRow key={entry.kind} entry={entry} wrap />
      ))}
      <p className="text-xs text-quiet">
        macOS · Linux — add this line to <Code>~/.zshrc</Code> or <Code>~/.bashrc</Code> in an editor, then open a new
        terminal.
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <CodeBlock className="truncate">{line}</CodeBlock>
        <CopyButton text={line} />
      </div>
    </div>
  );
}

function CommandRow({ entry, wrap = false }: { entry: ConnectCommand; wrap?: boolean }) {
  return (
    <div className={cn("grid grid-cols-[6rem_minmax(0,1fr)_auto] gap-2", wrap ? "items-start" : "items-center")}>
      <span className="text-xs text-quiet">{entry.label}</span>
      <CodeBlock className={wrap ? "break-words whitespace-pre-wrap" : "truncate"}>{entry.command}</CodeBlock>
      <CopyButton text={entry.command} />
    </div>
  );
}
