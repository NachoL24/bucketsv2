import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { db } from "@/server/db";
import { verifyPassword } from "./password";
import { FixedWindowRateLimiter } from "@/server/security/rate-limit";

export const googleEnabled = () => Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);
export const linkCookie = process.env.NODE_ENV === "production" ? "__Host-buckets-google-link" : "buckets-google-link";
const ttl = 5 * 60 * 1000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const limiter = new FixedWindowRateLimiter({ limit: 5, windowMs: 15 * 60 * 1000 });
const globalLimiter = new FixedWindowRateLimiter({ limit: 100, windowMs: 15 * 60 * 1000 });
const credentials = z.object({ email: z.string().email().max(254), password: z.string().min(8).max(1024) });
const googleProfile = z.object({ sub: z.string().min(1).max(255), email: z.string().email().max(254), email_verified: z.literal(true) });

export async function verifyLinkCredentials(email: unknown, password: unknown) {
  const parsed = credentials.safeParse({ email, password });
  if (!parsed.success || !globalLimiter.consume("all").allowed) return null;
  if (!limiter.consume(digest(parsed.data.email.toLowerCase())).allowed) return null;
  // Preserve the existing password login's exact email lookup semantics.
  const user = await db.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || !(await verifyPassword(user.passwordHash, parsed.data.password))) return null;
  return user;
}

export async function clearGoogleLinkIntentCookie() {
  (await cookies()).set(linkCookie, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0, expires: new Date(0) });
}

export async function createGoogleLinkIntent(user: { id: string; passwordHash: string }) {
  const token = randomBytes(32).toString("base64url");
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
    await tx.googleLinkIntent.deleteMany({ where: { OR: [{ userId: user.id }, { expiresAt: { lt: new Date() } }] } });
    await tx.googleLinkIntent.create({ data: {
      tokenHash: digest(token), userId: user.id, passwordFingerprint: digest(user.passwordHash), expiresAt: new Date(Date.now() + ttl),
    } });
  });
  (await cookies()).set(linkCookie, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: ttl / 1000 });
}

/** Called only after Auth.js verifies Google's OIDC token, state, nonce and PKCE. */
export async function resolveGoogleUser(profile: unknown, providerAccountId: string) {
  const parsed = googleProfile.safeParse(profile);
  if (!parsed.success || parsed.data.sub !== providerAccountId) return null;
  const jar = await cookies();
  const intentToken = jar.get(linkCookie)?.value;
  if (intentToken) {
    await clearGoogleLinkIntentCookie();
    if (!/^[A-Za-z0-9_-]{43}$/.test(intentToken)) return null;
    return db.$transaction(async (tx) => {
      const intent = await tx.googleLinkIntent.findUnique({ where: { tokenHash: digest(intentToken) }, });
      if (!intent) return null;
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${intent.userId}::uuid FOR UPDATE`;
      const currentUser = await tx.user.findUnique({ where: { id: intent.userId } });
      // Delete conditionally: only one concurrent callback can consume this proof.
      const consumed = await tx.googleLinkIntent.deleteMany({ where: { tokenHash: intent.tokenHash } });
      if (consumed.count !== 1 || intent.expiresAt <= new Date() || !currentUser || intent.passwordFingerprint !== digest(currentUser.passwordHash)) return null;
      if (currentUser.email.toLowerCase() !== parsed.data.email.toLowerCase()) return null;
      const existing = await tx.googleIdentity.findUnique({ where: { subject: parsed.data.sub } });
      if (existing) return existing.userId === intent.userId ? currentUser : null;
      const other = await tx.googleIdentity.findUnique({ where: { userId: intent.userId } });
      if (other) return null;
      await tx.googleIdentity.create({ data: { subject: parsed.data.sub, userId: intent.userId } });
      return currentUser;
    });
  }
  // Never choose a user by email and never create another User from a Google profile.
  const identity = await db.googleIdentity.findUnique({ where: { subject: parsed.data.sub }, include: { user: true } });
  return identity?.user ?? null;
}
