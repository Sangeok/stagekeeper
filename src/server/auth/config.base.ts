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
export const AFTER_SIGN_IN = "/projects";
export const ACCOUNT_SETTINGS_PATH = "/settings/account";
export const DEVICE_CONNECT_PATH = "/connect";
export const DEVICE_CONNECT_SIGN_IN_PATH = `/login?callbackUrl=${encodeURIComponent(DEVICE_CONNECT_PATH)}`;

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
    authorized({ auth, request: { method, nextUrl } }) {
      const { pathname } = nextUrl;
      if (PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((r) => pathname.startsWith(r))) return true;
      if (pathname === DEVICE_CONNECT_PATH && (!auth?.user || auth.user.restricted)) {
        const status = method === "GET" || method === "HEAD" ? 307 : 303;
        const destination = auth?.user?.restricted ? ACCOUNT_SETTINGS_PATH : DEVICE_CONNECT_SIGN_IN_PATH;
        return Response.redirect(new URL(destination, nextUrl), status);
      }
      return !!auth?.user;
    },
  },
} satisfies NextAuthConfig;
