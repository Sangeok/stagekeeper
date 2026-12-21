import "server-only";
import { runLocalRetention } from "../src/server/admin/api";
import { prisma } from "../src/server/db";

async function main() {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || args.length === 1 && args[0] !== "--prune") {
      console.error("Usage: npm run admin:retention:local [-- --prune]");
      process.exitCode = 1;
      return;
    }
    const result = await runLocalRetention(prisma, { prune: args[0] === "--prune" });
    if (!result) {
      console.error("Retention requires a matching isolated local database. Pruning also requires ADMIN_LOCAL_RETENTION=1.");
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify(result));
  } catch {
    console.error("Local retention failed.");
    process.exitCode = 1;
  } finally {
    try {
      await prisma.$disconnect();
    } catch {
      console.error("Local retention database cleanup failed.");
      process.exitCode = 1;
    }
  }
}

void main();
