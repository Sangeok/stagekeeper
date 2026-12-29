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
const SERVER_ACTION_HEADER = "next-action";

export const PUBLIC_PREFIXES = [SIGN_IN_PATH];
export const AFTER_SIGN_IN = "/projects";
export const ACCOUNT_SETTINGS_PATH = "/settings/account";
export const DEVICE_CONNECT_PATH = "/connect";
export const DEVICE_CONNECT_SIGN_IN_PATH = `${SIGN_IN_PATH}?callbackUrl=${encodeURIComponent(DEVICE_CONNECT_PATH)}`;

export function signInDestination(callbackUrl: string | string[] | undefined, origin: string): string {
  if (typeof callbackUrl !== "string") return AFTER_SIGN_IN;
  try {
    const target = new URL(callbackUrl, origin);
    return target.origin === new URL(origin).origin && target.pathname === DEVICE_CONNECT_PATH ? DEVICE_CONNECT_PATH : AFTER_SIGN_IN;
  } catch {
    return AFTER_SIGN_IN;
  }
}

function signInRedirect(requestUrl: string): Response {
  const callbackUrl = new URL(requestUrl);
  if (callbackUrl.searchParams.has(CHECKOUT_SESSION_PARAM)) {
    callbackUrl.searchParams.delete(CHECKOUT_SESSION_PARAM);
  }
  const signIn = new URL(SIGN_IN_PATH, requestUrl);
  signIn.searchParams.set("callbackUrl", callbackUrl.href);
  return Response.redirect(signIn, 307);
}

export const authConfigBase = {
  providers: [],
  session: { strategy: "jwt", maxAge: 60 * 60 * 8 },
  pages: { signIn: SIGN_IN_PATH },
  callbacks: {
    authorized({ auth, request: { method, headers, nextUrl } }) {
      const { pathname } = nextUrl;
      if (PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((r) => pathname.startsWith(r))) return true;
      if (pathname === DEVICE_CONNECT_PATH && (!auth?.user || auth.user.restricted)) {
        const status = method === "GET" || method === "HEAD" ? 307 : 303;
        const destination = auth?.user?.restricted ? ACCOUNT_SETTINGS_PATH : DEVICE_CONNECT_SIGN_IN_PATH;
        return Response.redirect(new URL(destination, nextUrl.href), status);
      }
      const checksSignInItself = method === "POST" && headers.has(SERVER_ACTION_HEADER);
      return !!auth?.user || checksSignInItself || signInRedirect(nextUrl.href);
    },
  },
} satisfies NextAuthConfig;
