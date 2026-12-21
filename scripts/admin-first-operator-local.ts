import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { firstOperatorTarget, parseFirstOperatorArgs, runLocalFirstOperator } from "../src/server/admin/api";

async function main() {
  const request = parseFirstOperatorArgs(process.argv.slice(2));
  const target = request && firstOperatorTarget(request.operatorId);
  if (!request || !target) {
    console.error("Local operator rehearsal denied. Use register, activate or revoke with --target; apply requires --expect and --confirm.");
    process.exitCode = 1;
    return;
  }
  let db: PrismaClient | undefined;
  try {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: target.url.href }) });
    const result = await runLocalFirstOperator(db, request);
    console.log(JSON.stringify(result));
    if (result.status !== "ready" && result.status !== "applied") process.exitCode = 1;
  } catch {
    console.error("Local operator rehearsal failed.");
    process.exitCode = 1;
  } finally {
    try {
      await db?.$disconnect();
    } catch {
      console.error("Local operator rehearsal database cleanup failed.");
      process.exitCode = 1;
    }
  }
}
void main();
