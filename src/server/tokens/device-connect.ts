import { randomBytes, randomInt } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "@/server/database-clock";
import { lockProjectOwnerIn } from "@/server/projects/api";
import type { RequestRateFailure } from "@/server/result";
import { hashToken, newToken } from "./token-crypto";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;
const CODE_ATTEMPTS = 5;
const REQUEST_TTL_MS = 10 * 60_000;
const CREATE_WINDOW_MS = 10 * 60_000;
const CREATE_LIMIT = 10;
const RETENTION_MS = 24 * 60 * 60_000;
const POLL_INTERVAL_SEC = 2;
const DEVICE_NAME_MAX = 64;
const DEVICE_OS = ["macos", "windows", "linux", "other"] as const;

type ConnectDb = Pick<PrismaClient, "deviceConnectRequest" | "userToken" | "$transaction">;
type ConnectCodeLimit = (userId: string) => Promise<RequestRateFailure | null>;
type ConnectLookupFailure = { ok: false; reason: "no-match" | "expired" };
type ConnectDecisionFailure = ConnectLookupFailure | { ok: false; reason: "session-ended" | "account-restricted" };
type CreateFailure = { ok: false; reason: string; code?: never };

export type DeviceOs = (typeof DEVICE_OS)[number];
export type ConnectDecision = "allow" | "deny";
export type ConnectTicket = { code: string; secret: string; expiresAt: string; interval: number };
export type ConnectRequestView = { name: string; os: DeviceOs; requestedAt: string };
export type ConnectedDevice = { name: string; os: DeviceOs };
export type ConnectReceipt =
  | { state: "unknown" }
  | { state: "slow-down"; retryAfterSec: number }
  | { state: "pending" | "denied" | "expired" | "used" }
  | { state: "connected"; token: string; device: ConnectedDevice };

class ReceiptTaken extends Error {
  constructor() { super("Connect request already received"); }
}

const isUniqueViolation = (error: unknown) => error instanceof Error && "code" in error && error.code === "P2002";
const isDeviceOs = (value: unknown): value is DeviceOs => DEVICE_OS.includes(value as DeviceOs);
const isExpired = (row: { expiresAt: Date }, at: Date) => at.getTime() >= row.expiresAt.getTime();
const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

function deviceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  return name.length >= 1 && name.length <= DEVICE_NAME_MAX ? name : null;
}

function normalizeCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = [...value.toUpperCase()].filter((character) => CODE_ALPHABET.includes(character)).join("");
  return code.length === CODE_LENGTH ? code : null;
}

function drawCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

function rateFailure(retryAfterSec: number): RequestRateFailure {
  return { ok: false, code: "RATE_LIMITED", retryAfterSec, reason: `Request limit reached. Retry after ${retryAfterSec} seconds.` };
}

export async function createConnectRequest(
  db: ConnectDb,
  input: { name: string; os: string; clientKey: string },
  at: Date,
): Promise<{ ok: true; item: ConnectTicket } | CreateFailure | RequestRateFailure> {
  const name = deviceName(input.name);
  if (!name) return { ok: false, reason: "Enter a device name of 1 to 64 characters." };
  if (!isDeviceOs(input.os)) return { ok: false, reason: "Choose a device OS: macos, windows, linux or other." };
  await db.deviceConnectRequest.deleteMany({ where: { expiresAt: { lt: new Date(at.getTime() - RETENTION_MS) } } });
  const expiresAt = new Date(at.getTime() + REQUEST_TTL_MS);
  for (let attempt = 1; ; attempt++) {
    const code = drawCode(), secret = randomBytes(32).toString("base64url");
    try {
      return await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.clientKey}))`;
        const recent = await tx.deviceConnectRequest.findMany({
          where: { clientKey: input.clientKey, createdAt: { gt: new Date(at.getTime() - CREATE_WINDOW_MS) } },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
          take: CREATE_LIMIT,
        });
        if (recent.length >= CREATE_LIMIT) {
          return rateFailure(Math.max(1, Math.ceil((recent[0].createdAt.getTime() + CREATE_WINDOW_MS - at.getTime()) / 1000)));
        }
        await tx.deviceConnectRequest.create({ data: {
          code, secretHash: hashToken(secret), deviceName: name, deviceOs: input.os, clientKey: input.clientKey, createdAt: at, expiresAt,
        } });
        return { ok: true as const, item: { code: formatCode(code), secret, expiresAt: expiresAt.toISOString(), interval: POLL_INTERVAL_SEC } };
      });
    } catch (error) {
      if (!isUniqueViolation(error) || attempt >= CODE_ATTEMPTS) throw error;
    }
  }
}

async function waitingRequest(db: Pick<ConnectDb, "deviceConnectRequest">, code: unknown, at: Date) {
  const normalized = normalizeCode(code);
  const row = normalized ? await db.deviceConnectRequest.findUnique({ where: { code: normalized } }) : null;
  if (!row || row.state !== "pending") return { ok: false, reason: "no-match" } as const;
  if (isExpired(row, at)) return { ok: false, reason: "expired" } as const;
  return { ok: true, row } as const;
}

export async function findConnectRequest(
  db: ConnectDb,
  limitCode: ConnectCodeLimit,
  input: { userId: string; code: string },
  at: Date,
): Promise<{ ok: true; item: ConnectRequestView } | ConnectLookupFailure | RequestRateFailure> {
  const limited = await limitCode(input.userId);
  if (limited) return limited;
  const found = await waitingRequest(db, input.code, at);
  if (!found.ok) return found;
  return { ok: true, item: { name: found.row.deviceName, os: found.row.deviceOs as DeviceOs, requestedAt: found.row.createdAt.toISOString() } };
}

export async function decideConnectRequest(
  db: ConnectDb,
  limitCode: ConnectCodeLimit,
  input: { userId: string; webSessionVersion: number; code: string; decision: ConnectDecision },
  at: Date,
): Promise<{ ok: true; item: null } | ConnectDecisionFailure | RequestRateFailure> {
  if (input.decision !== "allow" && input.decision !== "deny") throw new Error("Invalid connect decision");
  const limited = await limitCode(input.userId);
  if (limited) return limited;
  return db.$transaction(async (tx) => {
    await lockProjectOwnerIn(tx, input.userId);
    const user = await tx.user.findUnique({ where: { id: input.userId }, select: { webSessionVersion: true, restrictedAt: true } });
    if (!user || user.webSessionVersion !== input.webSessionVersion) return { ok: false, reason: "session-ended" };
    if (user.restrictedAt != null) return { ok: false, reason: "account-restricted" };
    const now = await readDatabaseClockIn(tx);
    const validAt = now > at ? now : at;
    const found = await waitingRequest(tx, input.code, validAt);
    if (!found.ok) return found;
    const decided = await tx.deviceConnectRequest.updateMany({
      where: { id: found.row.id, state: "pending", expiresAt: { gt: validAt } },
      data: { state: input.decision === "allow" ? "allowed" : "denied", userId: input.userId, decidedAt: at },
    });
    return decided.count === 1 ? { ok: true, item: null } : { ok: false, reason: "no-match" };
  }, { isolationLevel: "ReadCommitted" });
}

export async function receiveConnectRequest(db: ConnectDb, input: { secret: string }, at: Date): Promise<ConnectReceipt> {
  if (typeof input.secret !== "string" || !input.secret) return { state: "unknown" };
  const row = await db.deviceConnectRequest.findUnique({ where: { secretHash: hashToken(input.secret) } });
  if (!row) return { state: "unknown" };
  const polled = await db.deviceConnectRequest.updateMany({
    where: { id: row.id, OR: [{ polledAt: null }, { polledAt: { lte: new Date(at.getTime() - POLL_INTERVAL_SEC * 1000) } }] },
    data: { polledAt: at },
  });
  if (polled.count !== 1) {
    const wait = row.polledAt ? Math.ceil((row.polledAt.getTime() + POLL_INTERVAL_SEC * 1000 - at.getTime()) / 1000) : POLL_INTERVAL_SEC;
    return { state: "slow-down", retryAfterSec: Math.min(POLL_INTERVAL_SEC, Math.max(1, wait)) };
  }
  if (row.state === "denied") return { state: "denied" };
  if (row.state === "received") return { state: "used" };
  if (isExpired(row, at)) return { state: "expired" };
  if (row.state !== "allowed" || !row.userId) return { state: "pending" };
  const userId = row.userId;
  try {
    return await db.$transaction(async (tx): Promise<ConnectReceipt> => {
      await lockProjectOwnerIn(tx, userId);
      const current = await tx.deviceConnectRequest.findUnique({ where: { id: row.id } });
      if (!current || current.userId !== userId) return { state: "unknown" };
      if (current.state === "denied") return { state: "denied" };
      if (current.state === "received") return { state: "used" };
      const user = await tx.user.findUnique({ where: { id: userId }, select: { restrictedAt: true } });
      if (!user) return { state: "unknown" };
      if (user.restrictedAt != null) return { state: "denied" };
      const now = await readDatabaseClockIn(tx);
      const validAt = now > at ? now : at;
      if (isExpired(current, validAt)) return { state: "expired" };
      if (current.state !== "allowed") return { state: "pending" };
      const { plain, hash } = newToken();
      const token = await tx.userToken.create({
        data: { userId, hash, label: current.deviceName, deviceOs: current.deviceOs, usageTrackingStartedAt: at },
        select: { id: true },
      });
      const received = await tx.deviceConnectRequest.updateMany({
        where: { id: row.id, userId, state: "allowed", tokenId: null, expiresAt: { gt: validAt } },
        data: { state: "received", tokenId: token.id },
      });
      if (received.count !== 1) throw new ReceiptTaken();
      return { state: "connected", token: plain, device: { name: current.deviceName, os: current.deviceOs as DeviceOs } };
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error instanceof ReceiptTaken) return { state: "used" };
    throw error;
  }
}

export async function findConnectedDevice(db: Pick<PrismaClient, "userToken">, tokenId: string): Promise<ConnectedDevice | null> {
  const row = await db.userToken.findUnique({ where: { id: tokenId }, select: { label: true, deviceOs: true } });
  if (!row) return null;
  return { name: row.label, os: isDeviceOs(row.deviceOs) ? row.deviceOs : "other" };
}
