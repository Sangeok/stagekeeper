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
const SIGN_IN_PATH = "/login";
const CHECKOUT_SESSION_PARAM = "customer_session_token";

export const PUBLIC_PREFIXES = [SIGN_IN_PATH];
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

function signInRedirect(nextUrl: URL): Response {
  const callbackUrl = new URL(nextUrl.href);
  callbackUrl.searchParams.delete(CHECKOUT_SESSION_PARAM);
  const signIn = new URL(SIGN_IN_PATH, nextUrl);
  signIn.searchParams.set("callbackUrl", callbackUrl.href);
  return Response.redirect(signIn, 307);
}

export const authConfigBase = {
  providers: [],
  session: { strategy: "jwt", maxAge: 60 * 60 * 8 },
  pages: { signIn: SIGN_IN_PATH },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const { pathname } = nextUrl;
      if (PUBLIC_EXACT.has(pathname)) return true;
      if (PUBLIC_PREFIXES.some((r) => pathname.startsWith(r))) {
        return isLoggedIn ? Response.redirect(new URL(AFTER_SIGN_IN, nextUrl)) : true;
      }
      return isLoggedIn || signInRedirect(nextUrl);
    },
  },
} satisfies NextAuthConfig;
