import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { ownerRegistrationTarget, parseOwnerRegistrationArgs, runOwnerRegistration } from "../src/server/admin/api";

async function main() {
  const request = parseOwnerRegistrationArgs(process.argv.slice(2));
  const target = request && ownerRegistrationTarget(request.githubId);
  if (!request || !target) {
    console.error("Owner registration denied. Use register, activate, revoke or rotate with --target; apply also requires --expect and --confirm.");
    process.exitCode = 1;
    return;
  }
  let db: PrismaClient | undefined;
  try {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: target.url.href }) });
    const result = await runOwnerRegistration(db, request);
    console.log(JSON.stringify(result));
    if (result.status !== "ready" && result.status !== "applied") process.exitCode = 1;
  } catch {
    console.error("Owner registration failed.");
    process.exitCode = 1;
  } finally {
    try { await db?.$disconnect(); }
    catch {
      console.error("Owner registration database cleanup failed.");
      process.exitCode = 1;
    }
  }
}
void main();
