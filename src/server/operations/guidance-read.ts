import { isServiceNoticeText } from "@harness/app-core/service-guidance/notice-text.mjs";
import type { Prisma } from "@/generated/prisma/client";
import type { GuidanceSurface } from "./contracts";
import { overlappingNoticeSurfaces, readServiceDisplaySettingIn, serviceNoticeStateAt } from "./guidance-policy";

export async function readServiceGuidanceIn(tx: Prisma.TransactionClient, surface: GuidanceSurface, asOf: Date) {
  const scope = { surface: { in: overlappingNoticeSurfaces(surface) }, closure: null, endsAt: { gt: asOf } };
  const current = await tx.serviceNotice.findMany({
    where: { ...scope, visibleFrom: { lte: asOf } },
    select: { kind: true, title: true, message: true, visibleFrom: true, startsAt: true, endsAt: true, closure: true },
    take: 2,
  });
  if (current.length > 1) throw new Error("Overlapping service guidance");
  const row = current[0];
  let notice = null;
  let nextChangeAt: Date | null;
  if (row) {
    const state = serviceNoticeStateAt(row, asOf);
    if (!(state === "live" || (state === "upcoming" && row.kind === "maintenance"))
      || row.startsAt >= row.endsAt || row.visibleFrom > row.startsAt
      || !isServiceNoticeText(row.title, 72) || !isServiceNoticeText(row.message, 280)) throw new Error("Invalid service guidance");
    notice = { kind: row.kind, title: row.title, message: row.message, state, startsAt: row.startsAt, endsAt: row.endsAt };
    nextChangeAt = state === "upcoming" ? row.startsAt : row.endsAt;
  } else {
    const next = await tx.serviceNotice.findFirst({
      where: { ...scope, visibleFrom: { gt: asOf } },
      orderBy: { visibleFrom: "asc" },
      select: { visibleFrom: true },
    });
    nextChangeAt = next?.visibleFrom ?? null;
  }
  const projectGuide = surface === "projects" && (await readServiceDisplaySettingIn(tx, "project_guide")).value === "guide_on";
  return { version: 1 as const, asOf, surface, projectGuide, nextChangeAt, notice };
}
