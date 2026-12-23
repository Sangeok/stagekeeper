import { z } from "zod";

export const receiptLifetimeMs = 24 * 60 * 60 * 1000;
const futureToleranceMs = 5 * 60 * 1000;
const screen = z.enum([
  "home", "docs", "pricing", "login", "connect", "devices", "projects", "new_project", "board",
  "backlog", "pipeline", "inbox", "history", "billing", "settings",
]);
const fields = {
  version: z.literal(1),
  actor: z.literal("browser"),
  eventId: z.uuidv4(),
  occurredAt: z.iso.datetime(),
  screen,
};
const event = z.discriminatedUnion("name", [
  z.strictObject({ ...fields, name: z.literal("page_viewed"), detail: z.enum(["direct", "internal", "search", "github", "other"]) }),
  z.strictObject({ ...fields, name: z.literal("navigation_taken"), detail: screen }),
  z.strictObject({ ...fields, name: z.literal("action_clicked"), detail: z.enum(["install_copy", "sign_in", "new_project", "open_pipeline"]) }),
  z.strictObject({ ...fields, name: z.literal("setup_attempted"), detail: z.enum(["connect", "register"]) }),
  z.strictObject({ ...fields, name: z.literal("visible_interval"), detail: z.literal("visible"), seconds: z.int().min(1).max(1800) }),
]);

export type UsageEvent = z.infer<typeof event>;

export function parseUsageEvent(input: unknown, now: number): UsageEvent | null {
  const parsed = event.safeParse(input);
  if (!parsed.success) return null;
  const value = parsed.data;
  const at = Date.parse(value.occurredAt);
  if (!Number.isFinite(at) || at <= now - receiptLifetimeMs || at > now + futureToleranceMs
    || (value.name === "navigation_taken" && value.screen === value.detail)) return null;
  return value;
}
