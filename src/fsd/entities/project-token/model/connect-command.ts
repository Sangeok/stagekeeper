import { PLUGIN_ID } from "@/fsd/shared/config/plugin-install";

export type ShellKind = "powershell" | "gitbash";

export type ConnectCommand = { kind: ShellKind; label: string; command: string };

const TOKEN_VARIABLE = "HARNESS_TOKEN";

export function saveCommands(): ConnectCommand[] {
  return [
    {
      kind: "powershell",
      label: "PowerShell",
      command: `$t = Read-Host "${TOKEN_VARIABLE}" -AsSecureString; $p = [Net.NetworkCredential]::new("", $t).Password; [Environment]::SetEnvironmentVariable("${TOKEN_VARIABLE}", $p, "User"); $env:${TOKEN_VARIABLE} = $p`,
    },
    {
      kind: "gitbash",
      label: "Git Bash",
      command: `read -rsp "${TOKEN_VARIABLE}: " t && setx ${TOKEN_VARIABLE} "$t" >/dev/null && export ${TOKEN_VARIABLE}="$t"; unset t`,
    },
  ];
}

export function profileLine(token: string): string {
  return `export ${TOKEN_VARIABLE}="${token}"`;
}

export const codexInstallCommands: readonly string[] = [
  "codex plugin marketplace add .",
  `codex plugin add ${PLUGIN_ID}`,
];

export function codexMcpCommand(mcpUrl: string): string {
  const url = new URL(mcpUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Invalid MCP URL");
  const quoted = `'${url.href.replaceAll("'", "%27")}'`;
  return `codex mcp add harness --url ${quoted} --bearer-token-env-var ${TOKEN_VARIABLE}`;
}
