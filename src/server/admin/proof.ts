import { createHash, createHmac, createPublicKey, verify, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const env = z.object({
  ADMIN_REALM: z.enum(["local", "preview", "production"]),
  ADMIN_SERVICE_ORIGIN: z.url(),
  ADMIN_VERIFY_KEY: z.string().min(1),
});
export function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
export function verifyProof(request: Request, body: string, route: string, now: number): string | null {
  const result = env.safeParse(process.env);
  if (!result.success) return null;
  const { ADMIN_REALM: realm, ADMIN_SERVICE_ORIGIN: origin, ADMIN_VERIFY_KEY: key } = result.data;
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== realm) return null;
  if (
    new URL(origin).origin !== origin ||
    (realm === "local" ? !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) : !origin.startsWith("https://"))
  )
    return null;
  const u = new URL(request.url);
  if (realm === "production" && (process.env.ADMIN_OWNER_GITHUB_ID !== undefined || process.env.ADMIN_OWNER_AUTH !== undefined)
    && u.origin !== origin) return null;
  if (u.pathname !== route || u.search || request.headers.get("host") !== new URL(origin).host) return null;
  const proof = request.headers.get("x-admin-proof") ?? "";
  const nonce = request.headers.get("x-admin-nonce") ?? "";
  const time = request.headers.get("x-admin-time") ?? "";
  const session = request.headers.get("x-admin-session") ?? "";
  if (
    !z.uuid().safeParse(nonce).success ||
    !/^\d{13}$/.test(time) ||
    Math.abs(now - Number(time)) > 30000 ||
    !/^[a-zA-Z0-9_-]{86}$/.test(proof)
  )
    return null;
  const message = [
    "stagekeeper-admin-v1",
    realm,
    origin,
    request.method,
    route,
    time,
    nonce,
    digest(session),
    digest(body),
  ].join("\n");
  const publicKey = createPublicKey({ key: Buffer.from(key, "base64"), type: "spki", format: "der" });
  if (publicKey.asymmetricKeyType !== "ed25519") return null;
  return verify(null, Buffer.from(message), publicKey, Buffer.from(proof, "base64url")) ? nonce : null;
}
export function matchesCode(secret: string, code: string, step: number): boolean {
  if (!validOtpSecret(secret) || !/^\d{6}$/.test(code)) return false;
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", Buffer.from(secret, "hex")).update(bytes).digest();
  const value = (mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff) % 1000000;
  return timingSafeEqual(Buffer.from(String(value).padStart(6, "0")), Buffer.from(code));
}

export function validOtpSecret(secret: string) {
  return /^[a-f0-9]{40,128}$/i.test(secret) && secret.length % 2 === 0;
}
