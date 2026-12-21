
import "server-only";
import NextAuth from "next-auth";
import { cache } from "react";
import { authConfig } from "./config";

const { auth: authenticateRequest, handlers, signIn, signOut } = NextAuth(authConfig);
export const auth = cache(authenticateRequest);
export { authenticateRequest, handlers, signIn, signOut };
