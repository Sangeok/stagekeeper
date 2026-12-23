import { z } from "zod";
import { accountStatusSchema, memberRefSchema as memberRef } from "./settings-policy";
const joined = z.strictObject({ from: z.iso.date(), until: z.iso.date() }).refine((d) => d.from < d.until);
const filters = z.strictObject({
  plan: z.enum(["free", "pro", "max"]).optional(),
  source: z.enum(["default", "manual", "polar"]).optional(),
  joined: joined.optional(),
  connected: z.boolean().optional(),
  registered: z.boolean().optional(),
  limitReached: z.boolean().optional(),
  accountStatus: accountStatusSchema.optional(),
});
export const querySchema = z.strictObject({
  search: z
    .discriminatedUnion("by", [
      z.strictObject({
        by: z.literal("login"),
        value: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .regex(/^[A-Za-z0-9.-]+$/),
      }),
      z.strictObject({ by: z.literal("githubId"), value: z.number().int().positive().max(2147483647) }),
    ])
    .optional(),
  filters: filters.default({}),
  sort: z.strictObject({ by: z.enum(["joinedAt", "usage", "projects"]), order: z.enum(["asc", "desc"]) }).optional(),
  page: z.number().int().min(1).max(1000000).default(1),
  pageSize: z.union([z.literal(20), z.literal(50), z.literal(100)]).default(20),
});
export const detailSchema = z.strictObject({ memberRef, tab: z.enum(["overview", "devices", "projects", "usage"]) });
export const supportSchema = z.strictObject({
  memberRef,
  reasonCode: z.enum(["execution_support", "connection_support", "onboarding_support"]),
});

export const projectQuerySchema = z.strictObject({
  memberRef,
  supportId: memberRef.optional(),
  state: z.enum(["selected", "unselected", "disconnected"]).optional(),
  page: z.number().int().min(1).max(1000000).default(1),
});
export const projectDetailSchema = z.strictObject({ memberRef, supportId: memberRef });
export const runQuerySchema = projectDetailSchema.extend({
  reasonCode: z.enum(["execution_support", "onboarding_support"]),
  page: z.number().int().min(1).max(1000000).default(1),
  withDiagnostics: z.literal(true).optional(),
});

export const billingMemberSchema = z.strictObject({
  memberRef,
  reasonCode: z.enum(["payment_support", "subscription_support", "refund_support"]),
  page: z.number().int().min(1).max(1000000),
});
