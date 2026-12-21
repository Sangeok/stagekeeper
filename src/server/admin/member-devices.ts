import { createHmac } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { ChangeContext } from "./change-context";
import { accountStatus, pageSize, resolvedPage, type ChangePlan, type MemberIntent } from "./settings-policy";

type DB = Prisma.TransactionClient;
const deviceSelect = { id: true, deviceOs: true, createdAt: true, lastUsedAt: true, expiresAt: true } as const;
type Device = Prisma.UserTokenGetPayload<{ select: typeof deviceSelect }>;

function activeTokens(now: Date) {
  return { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
}

export function eligibleDevices(now: Date) {
  return { ...activeTokens(now), parentTokenId: null };
}

export function memberDeviceOs(os: string | null) {
  return os === "macos" || os === "windows" || os === "linux" ? os : "other";
}

function deviceRef(context: ChangeContext, memberRef: string, id: string) {
  return createHmac("sha256", context.changeKey).update(JSON.stringify(["member-device-ref", memberRef, id])).digest("hex").slice(0, 32);
}

function displayedIdentity(device: Device) {
  return JSON.stringify([memberDeviceOs(device.deviceOs), device.createdAt, device.lastUsedAt]);
}

function activeDevicesIn(tx: DB, userId: string, now: Date) {
  return tx.userToken.findMany({
    where: { userId, ...eligibleDevices(now) },
    select: deviceSelect,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
}

function displayedIdentityCounts(devices: Device[]) {
  const counts = new Map<string, number>();
  for (const device of devices) {
    const identity = displayedIdentity(device);
    counts.set(identity, (counts.get(identity) ?? 0) + 1);
  }
  return counts;
}

export async function readControlDevicesIn(tx: DB, memberRef: string, requestedPage: number, context: ChangeContext) {
  const devices = await activeDevicesIn(tx, memberRef, context.now);
  const counts = displayedIdentityCounts(devices);
  const page = resolvedPage(requestedPage, devices.length);
  return {
    page, pageSize, total: devices.length,
    entries: devices.slice((page - 1) * pageSize, page * pageSize).map(device => ({
      deviceRef: deviceRef(context, memberRef, device.id),
      os: memberDeviceOs(device.deviceOs),
      createdAt: device.createdAt,
      lastUsedAt: device.lastUsedAt,
      ambiguous: (counts.get(displayedIdentity(device)) ?? 0) > 1,
    })),
  };
}

export function waitingReceipts(userId: string, now: Date) {
  return { userId, state: "allowed", tokenId: null, expiresAt: { gt: now } };
}

export async function lockMemberCredentialsIn(tx: DB, userId: string, now: Date, includeReceipts: boolean) {
  await tx.$queryRaw`SELECT id FROM "UserToken"
    WHERE "userId" = ${userId} AND "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
    ORDER BY id FOR UPDATE`;
  if (includeReceipts) await tx.$queryRaw`SELECT id FROM "DeviceConnectRequest"
    WHERE "userId" = ${userId} AND state = 'allowed' AND "tokenId" IS NULL AND "expiresAt" > ${now}
    ORDER BY id FOR UPDATE`;
}

export async function readMemberSessionScopeIn(tx: DB, userId: string, context: ChangeContext, selectedRef?: string) {
  const { now } = context;
  const devices = await activeDevicesIn(tx, userId, now);
  let selected = devices;
  if (selectedRef !== undefined) {
    const device = devices.find(row => deviceRef(context, userId, row.id) === selectedRef);
    if (!device) return { status: 404 } as const;
    const identity = displayedIdentity(device);
    if (devices.some(row => row.id !== device.id && displayedIdentity(row) === identity)) return { status: 409 } as const;
    selected = [device];
  }
  const web = selectedRef === undefined;
  const direct = selected.map(device => device.id);
  const runners = await tx.userToken.findMany({
    where: { userId, parentTokenId: { in: direct }, ...activeTokens(now) },
    select: { id: true, parentTokenId: true, expiresAt: true },
    orderBy: { id: "asc" },
  });
  const pending = web ? await tx.deviceConnectRequest.findMany({
    where: waitingReceipts(userId, now),
    select: { id: true, expiresAt: true, decidedAt: true },
    orderBy: { id: "asc" },
  }) : [];
  const credentials = [...direct, ...runners.map(runner => runner.id)];
  const expiresAt = [...selected, ...runners, ...pending].reduce(
    (first, row) => Math.min(first, row.expiresAt?.getTime() ?? Infinity), Infinity,
  );
  return {
    status: 200 as const,
    impact: { affected: direct.length, runners: runners.length, pending: pending.length },
    state: [
      runners, pending,
      selected.map(({ id, deviceOs, createdAt, expiresAt }) => [id, deviceOs, createdAt, expiresAt]),
    ],
    validUntil: Number.isFinite(expiresAt) ? new Date(expiresAt) : undefined,
    async revokeIn(db: DB, at: Date) {
      if (credentials.length) {
        const updated = await db.userToken.updateMany({
          where: { userId, id: { in: credentials }, ...activeTokens(at) }, data: { revokedAt: at },
        });
        if (updated.count !== credentials.length) throw new Error("Member credential set changed");
      }
      if (pending.length) {
        const updated = await db.deviceConnectRequest.updateMany({
          where: { ...waitingReceipts(userId, at), id: { in: pending.map(receipt => receipt.id) } },
          data: { state: "denied" },
        });
        if (updated.count !== pending.length) throw new Error("Member receipt set changed");
      }
    },
  };
}

export async function planMemberDeviceChangeIn(
  tx: DB,
  intent: Exclude<MemberIntent, { action: "member_plan_change" | "member_delete" }>,
  user: { id: string; memberActionVersion: number; webSessionVersion: number; restrictedAt: Date | null },
  openRuns: string[],
  context: ChangeContext,
): Promise<ChangePlan> {
  const { id: userId, memberActionVersion, webSessionVersion, restrictedAt } = user;
  const before = accountStatus(restrictedAt);
  if (intent.action === "member_restrict" && before === "restricted" || intent.action === "member_restore" && before === "active")
    return { status: 409 };
  const selectedRef = intent.action === "member_device_revoke" ? intent.deviceRef : undefined;
  const scope = await readMemberSessionScopeIn(tx, userId, context, selectedRef);
  if (scope.status !== 200) return scope;
  const web = selectedRef === undefined;
  const changesRestriction = intent.action === "member_restrict" || intent.action === "member_restore";
  const summary = { kind: "member" as const, memberRef: userId, ...scope.impact, openRuns: openRuns.length };
  return {
    status: 200,
    impact: changesRestriction
      ? { ...summary, before, after: intent.action === "member_restrict" ? "restricted" : "active", web: true }
      : { ...summary, before: "active", after: "ended", deviceRef: selectedRef ?? null, web },
    state: [memberActionVersion, webSessionVersion, restrictedAt, openRuns, scope.state],
    validUntil: scope.validUntil,
    async applyIn(db, at) {
      await scope.revokeIn(db, at);
      await db.user.update({
        where: { id: userId, memberActionVersion, webSessionVersion },
        data: {
          memberActionVersion: { increment: 1 },
          webSessionVersion: web ? { increment: 1 } : undefined,
          restrictedAt: changesRestriction ? intent.action === "member_restrict" ? at : null : undefined,
        },
        select: { id: true },
      });
    },
  };
}
