import { z } from "zod";
import { fixedSyntheticDatabase } from "./metrics-access";

const operatorId = z.number().int().min(2_100_000_000).max(2_100_000_999);
const revision = z.number().int().nonnegative().max(2147483647).nullable();

export const firstOperatorRequest = z.strictObject({
  action: z.enum(["register", "activate", "revoke"]),
  operatorId,
  apply: z.strictObject({
    expectedRevision: revision,
    confirmation: z.string(),
  }).optional(),
});

export type FirstOperatorRequest = z.infer<typeof firstOperatorRequest>;

export function confirmedFirstOperator(request: FirstOperatorRequest) {
  if (!request.apply) return true;
  const expected = request.apply.expectedRevision ?? "absent";
  return request.apply.confirmation === [request.action, request.operatorId, expected].join(":");
}

export function parseFirstOperatorArgs(args: string[]): FirstOperatorRequest | null {
  const [action, targetFlag, target, applyFlag, expectFlag, expected, confirmFlag, confirmation] = args;
  if (targetFlag !== "--target" || !/^[1-9]\d{9}$/.test(target ?? "")) return null;
  const request = { action, operatorId: Number(target) };
  if (args.length === 3) return firstOperatorRequest.safeParse(request).data ?? null;
  if (args.length !== 8 || applyFlag !== "--apply" || expectFlag !== "--expect" || confirmFlag !== "--confirm"
    || expected !== "absent" && !/^(?:0|[1-9]\d*)$/.test(expected)) return null;
  const parsed = firstOperatorRequest.safeParse({
    ...request,
    apply: { expectedRevision: expected === "absent" ? null : Number(expected), confirmation },
  }).data;
  return parsed && confirmedFirstOperator(parsed) ? parsed : null;
}

export function firstOperatorTarget(targetId: number, env: Readonly<Record<string, string | undefined>> = process.env) {
  if (!operatorId.safeParse(targetId).success || env.ADMIN_LOCAL_FIRST_OPERATOR_ID !== String(targetId)
    || env.ADMIN_REALM !== "local" || env.VERCEL || env.VERCEL_ENV || env.NODE_ENV === "production"
    || env.AWS_LAMBDA_FUNCTION_NAME || env.NETLIFY || env.RENDER || env.K_SERVICE)
    return null;
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl || databaseUrl !== env.TEST_DATABASE_URL) return null;
  const name = fixedSyntheticDatabase(env.ADMIN_REALM, databaseUrl);
  if (name !== "stagekeeper_test_suite" && name !== "stagekeeper_test_ci") return null;
  const url = new URL(databaseUrl);
  const origin = env.ADMIN_SERVICE_ORIGIN;
  if (!url.username || !url.port || !origin || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)
    || URL.parse(origin)?.origin !== origin) return null;
  let role: string;
  try {
    role = decodeURIComponent(url.username);
  } catch {
    return null;
  }
  return { name, url, role, githubActions: env.CI === "true" && env.GITHUB_ACTIONS === "true" };
}
