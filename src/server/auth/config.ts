import { logger } from "@/lib/logger";
import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import { googleEnabled, resolveGoogleUser } from "./google";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";

import { db } from "@/server/db";
import { verifyPassword } from "./password";
import { checkAuthRateLimit } from "@/server/security/auth-rate-limit";

const credentialsSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(1024),
});

// Credentials + JWT: NO usamos @auth/prisma-adapter (es para OAuth/sesiones en DB).
// Sin middleware: el guard de rutas vive en (dashboard)/layout.tsx (Server Component,
// runtime Node) para que argon2 nativo pueda correr. Ver spec §4.1.
export const authConfig = {
  logger: {
    error: () => logger.error({ event: "auth_error", outcome: "failed" }),
    warn: () => logger.warn({ event: "auth_warning" }),
    debug: () => {},
  },
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    ...(googleEnabled() ? [Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      checks: ["pkce", "state", "nonce"],
      authorization: { params: { scope: "openid email profile", prompt: "select_account" } },
    })] : []),
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      authorize: async (raw, request) => {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;

        const { email, password } = parsed.data;
        if (!(await checkAuthRateLimit("login", request.headers, email.toLowerCase())).allowed) return null;
        const user = await db.user.findUnique({ where: { email } });
        if (!user) return null;

        const ok = await verifyPassword(user.passwordHash, password);
        if (!ok) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.displayName ?? null,
        };
      },
    }),
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider !== "google") return true;
      const existing = await resolveGoogleUser(profile, account.providerAccountId);
      if (!existing) return "/google-link?error=link_required";
      // Auth.js passes this same object into its JWT callback (no adapter).
      user.id = existing.id;
      user.email = existing.email;
      user.name = existing.displayName;
      return true;
    },
    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.sub = user.id;
      }
      return token;
    },
    session({ session, token }) {
      if (token.id) {
        session.user.id = token.id as string;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
