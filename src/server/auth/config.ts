import type { NextAuthConfig } from "next-auth";
import GitHub from "next-auth/providers/github";
import { prisma } from "@/server/db";
import { authConfigBase } from "./config.base";

export const authConfig = {
  ...authConfigBase,
  providers: [GitHub],
  callbacks: {
    ...authConfigBase.callbacks,
    async jwt({ token, account, profile, trigger }) {
      if (trigger === "signIn" || trigger === "signUp") {
        if (account?.provider !== "github" || !profile) return null;
        const raw = profile as { id?: number | string; login?: string };
        const githubId = Number(raw.id);
        if (!Number.isInteger(githubId)) throw new Error("github profile has no usable numeric id");
        const login = typeof raw.login === "string" ? raw.login : String(githubId);
        const user = await prisma.user.upsert({
          where: { githubId }, create: { githubId, login }, update: { login },
          select: { id: true, webSessionVersion: true, restrictedAt: true },
        });
        return { ...token, uid: user.id, webSessionVersion: user.webSessionVersion, restricted: user.restrictedAt != null };
      }
      const version = token.webSessionVersion === undefined ? 0 : token.webSessionVersion;
      if (typeof token.uid !== "string" || !token.uid || !Number.isSafeInteger(version) || version < 0) return null;
      const user = await prisma.user.findUnique({ where: { id: token.uid }, select: { webSessionVersion: true, restrictedAt: true } });
      return user?.webSessionVersion === version ? { ...token, restricted: user.restrictedAt != null } : null;
    },
    session({ session, token }) {
      return { ...session, user: { ...session.user, id: token.uid ?? "", webSessionVersion: token.webSessionVersion ?? 0, restricted: token.restricted === true } };
    },
  },
} satisfies NextAuthConfig;
