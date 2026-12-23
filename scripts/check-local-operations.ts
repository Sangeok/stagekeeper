import "server-only";
import { checkLocalOperations } from "../src/server/operations/api.server";
import { prisma } from "../src/server/db";

async function main(): Promise<void> {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || args.length === 1 && args[0] !== "--prune") {
      console.error("Usage: npm run ops:check:local [-- --prune]");
      process.exitCode = 1;
      return;
    }
    const result = await checkLocalOperations({ prune: args[0] === "--prune" });
    if (!result) {
      console.error("Local operations requires an enabled, matching loopback test database.");
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify(result));
    if (result.failed) process.exitCode = 1;
  } catch {
    console.error("Local operations check failed.");
    process.exitCode = 1;
  } finally {
    try {
      await prisma.$disconnect();
    } catch {
      console.error("Local operations database cleanup failed.");
      process.exitCode = 1;
    }
  }
}

void main();
