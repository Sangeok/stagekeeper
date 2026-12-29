import "server-only";
import { runBillingEvidenceBatch } from "../src/server/billing/api.server";

function parseArgs(args: string[]) {
  const [confirmFlag, confirmation, limitFlag, limit, offsetFlag, offset] = args;
  if (confirmFlag !== "--confirm" || confirmation !== "sandbox" || limitFlag !== "--limit"
    || !/^[1-9]\d{0,2}$/.test(limit ?? "")) return null;
  if (args.length === 4) return { confirmation, limit: Number(limit) };
  if (args.length !== 6 || offsetFlag !== "--offset" || !/^(0|[1-9]\d{0,9})$/.test(offset ?? "")) return null;
  return { confirmation, limit: Number(limit), offset: Number(offset) };
}

async function main() {
  const input = parseArgs(process.argv.slice(2));
  if (!input) {
    console.error("Use --confirm sandbox --limit 1..200 [--offset N]");
    process.exitCode = 1;
    return;
  }
  const result = await runBillingEvidenceBatch(input);
  console.log(JSON.stringify(result));
  if (result.status !== "complete" && result.status !== "empty") process.exitCode = 1;
}

void main().catch(() => {
  console.error("Local billing reconciliation failed.");
  process.exitCode = 1;
});
