import { z } from "zod";
import { isServiceNoticeText } from "@harness/app-core/service-guidance/notice-text.mjs";

const instant = z.iso.datetime({ precision: 3 }).refine(value => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
});
const surfaceSchema = z.enum(["projects", "devices"]);
const publicNotice = z.strictObject({
  kind: z.enum(["announcement", "maintenance"]),
  title: z.string().refine(value => isServiceNoticeText(value, 72)),
  message: z.string().refine(value => isServiceNoticeText(value, 280)),
  state: z.enum(["upcoming", "live"]),
  startsAt: instant,
  endsAt: instant,
});
const guidanceSchema = z.strictObject({
  version: z.literal(1),
  asOf: instant,
  surface: surfaceSchema,
  projectGuide: z.boolean(),
  nextChangeAt: instant.nullable(),
  notice: publicNotice.nullable(),
});

export type GuidanceSurface = z.infer<typeof surfaceSchema>;
export type ServiceGuidanceSnapshot = z.infer<typeof guidanceSchema>;

export function parseServiceGuidance(raw: unknown, surface: GuidanceSurface): ServiceGuidanceSnapshot | null {
  const parsed = guidanceSchema.safeParse(raw);
  if (!parsed.success) return null;
  const result = parsed.data;
  const { asOf, notice, nextChangeAt } = result;
  if (result.surface !== surface || (surface === "devices" && result.projectGuide)
    || (nextChangeAt !== null && nextChangeAt <= asOf)) return null;
  if (!notice) return result;
  if (notice.startsAt >= notice.endsAt || notice.endsAt <= asOf) return null;
  if (notice.state === "upcoming") {
    return notice.kind === "maintenance" && asOf < notice.startsAt && nextChangeAt === notice.startsAt ? result : null;
  }
  return asOf >= notice.startsAt && nextChangeAt === notice.endsAt ? result : null;
}
