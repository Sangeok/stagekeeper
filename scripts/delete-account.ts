import "dotenv/config";
import { deleteUserAccount } from "../src/server/account/api.server";
import { prisma } from "../src/server/db";

const USAGE = "Usage: npm run account:delete -- <github login | github id> [--confirm <github login>]";

function arguments_(): { target: string; confirm: string | null } | null {
  const args = process.argv.slice(2);
  const at = args.indexOf("--confirm");
  const confirm = at === -1 ? null : args[at + 1] ?? "";
  const rest = at === -1 ? args : [...args.slice(0, at), ...args.slice(at + 2)];
  return rest.length === 1 && rest[0] && !rest[0].startsWith("--") && confirm !== "" ? { target: rest[0], confirm } : null;
}

async function main(): Promise<void> {
  const input = arguments_();
  if (!input) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (!process.env.DATABASE_URL || !process.env.AUTH_SECRET) {
    console.error("DATABASE_URL and AUTH_SECRET are required. AUTH_SECRET must be the one the deployed app uses.");
    process.exitCode = 2;
    return;
  }
  const where = /^\d+$/.test(input.target) ? { githubId: Number(input.target) } : { login: input.target };
  const users = await prisma.user.findMany({ where, select: { id: true, login: true, githubId: true, createdAt: true, _count: { select: { ownedProjects: true } } } });
  if (users.length !== 1) {
    console.error(users.length === 0 ? `no user matches ${input.target}` : `ambiguous: github ids ${users.map((user) => user.githubId).join(", ")} — pass the github id`);
    process.exitCode = 1;
    return;
  }
  const [user] = users;
  console.log(`account: ${user.login} (github id ${user.githubId}), created ${user.createdAt.toISOString()}, projects ${user._count.ownedProjects}`);
  if (input.confirm !== user.login) {
    console.log(`nothing deleted. To delete this account and all its records, add: --confirm ${user.login}`);
    return;
  }
  const result = await deleteUserAccount(user.id);
  if (!result.subscriptionEnded) {
    console.error("nothing deleted: the Polar subscription could not be ended. Check the POLAR_ settings and try again.");
    process.exitCode = 1;
    return;
  }
  console.log(result.deleted ? "deleted." : "nothing deleted: the account was already gone.");
  if (!result.githubAccessRevoked) console.log("GitHub did not confirm that access was revoked. Tell the person to remove Stagekeeper in their GitHub settings.");
}

main()
  .catch(() => {
    console.error("Account deletion failed. Read the account again before retrying.");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect().catch(() => undefined));
