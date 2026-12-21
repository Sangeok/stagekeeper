import NextAuth from "next-auth";
import type { NextFetchEvent, NextProxy, NextRequest } from "next/server";
import { authConfigBase, DEVICE_CONNECT_PATH } from "@/server/auth/config.base";

const authenticateCookie = NextAuth(authConfigBase).auth;

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  const authenticate = request.nextUrl.pathname === DEVICE_CONNECT_PATH
    ? (await import("@/server/auth/index")).authenticateRequest
    : authenticateCookie;
  return (authenticate as unknown as NextProxy)(request, event);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|robots.txt|icon|apple-icon|opengraph-image|sitemap\\.xml$).*)"],
};
