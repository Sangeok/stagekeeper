import type { NextAuthConfig } from "next-auth";

export const PUBLIC_EXACT = new Set([
  "/",
  "/docs",
  "/docs/getting-started",
  "/docs/automation",
  "/docs/approval-gates",
  "/docs/security",
  "/pricing",
  "/privacy",
  "/terms",
  "/account-deleted",
]);
export const PUBLIC_PREFIXES = ["/login"];
export const AFTER_SIGN_IN = "/projects";const DEVICE_CONNECT_PATH = "/connect";

export function signInDestination(callbackUrl: string | string[] | undefined, origin: string): string {
  if (typeof callbackUrl !== "string") return AFTER_SIGN_IN;
  try {
    const target = new URL(callbackUrl, origin);
    return target.origin === new URL(origin).origin && target.pathname === DEVICE_CONNECT_PATH ? DEVICE_CONNECT_PATH : AFTER_SIGN_IN;
  } catch {
    return AFTER_SIGN_IN;
  }
}

export const authConfigBase = {
  providers: [],
  session: { strategy: "jwt", maxAge: 60 * 60 * 8 },
  pages: { signIn: "/login" },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const { pathname } = nextUrl;
      if (PUBLIC_EXACT.has(pathname)) return true;
      if (PUBLIC_PREFIXES.some((r) => pathname.startsWith(r))) {
        return isLoggedIn ? Response.redirect(new URL(AFTER_SIGN_IN, nextUrl)) : true;
      }
      return isLoggedIn;
    },
  },
} satisfies NextAuthConfig;
