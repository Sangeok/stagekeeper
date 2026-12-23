
import type { DefaultSession } from "next-auth";
declare module "next-auth" {
  interface Session { user: { id: string; webSessionVersion: number; restricted: boolean } & DefaultSession["user"] }
}
declare module "next-auth/jwt" {
  interface JWT { uid?: string; webSessionVersion?: number; restricted?: boolean }
}
