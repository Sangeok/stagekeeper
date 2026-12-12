import { z } from "zod";
import { grantUsageResets } from "@/server/usage/api";
import { withPrisma } from "./lib/prisma";

const args = z.tuple([
  z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive()),
  z.enum(["event", "compensation"]),
  z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().min(1).max(1000)),
  z.union([z.literal("never"), z.iso.datetime()]),
  z.uuid(),
]);

async function main() {
  const parsed = args.safeParse(process.argv.slice(2));
  if (!parsed.success) {
    console.error("usage: npm run usage:grant -- <GitHub numeric ID> <event|compensation> <1-1000> <UTC ISO date-time|never> <request UUID>");
    process.exitCode = 2;
    return;
  }
  const [githubId, source, count, expiry, requestId] = parsed.data;
  const expiresAt = expiry === "never" ? null : new Date(expiry).toISOString();
  await withPrisma(async db => {
    const user = await db.user.findUniqueOrThrow({ where: { githubId }, select: { id: true, login: true } });
    const result = await grantUsageResets(db, user.id, { source, requestId, count, expiresAt });
    console.info(result, { githubId, login: user.login, source, count, expiresAt, requestId });
  });
}

main().catch(() => {
  console.error("Check the GitHub ID, future expiry and grant details. Retry only with the same request UUID.");
  process.exitCode = 1;
});
