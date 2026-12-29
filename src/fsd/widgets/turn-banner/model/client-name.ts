import { CLIENTS, parseClient } from "@harness/shared/execution/client-runtime.mjs";
import type { RuntimeClient } from "./next-step";

export const CLIENT_NAMES: Record<RuntimeClient, string> = { claude: "Claude Code", codex: "Codex" };
export const CLIENT_OPTIONS = CLIENTS.map(parseClient).map(value => ({ value, label: CLIENT_NAMES[value] }));
