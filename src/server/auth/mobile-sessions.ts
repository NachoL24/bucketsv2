import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

export const MOBILE_ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;
export const MOBILE_REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;

const ACCESS_TOKEN_PREFIX = "bkt_mobile_at_";
const REFRESH_TOKEN_PREFIX = "bkt_mobile_rt_";

export type MobileSessionTokens = {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  refreshExpiresAt: Date;
};

function generateToken(prefix: string): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export function hashMobileToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function createTokenPair() {
  const accessToken = generateToken(ACCESS_TOKEN_PREFIX);
  const refreshToken = generateToken(REFRESH_TOKEN_PREFIX);
  return {
    accessToken,
    refreshToken,
    accessTokenHash: hashMobileToken(accessToken),
    tokenHash: hashMobileToken(refreshToken),
  };
}

export async function issueMobileSession(db: PrismaClient, userId: string, deviceLabel?: string): Promise<MobileSessionTokens> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + MOBILE_ACCESS_TOKEN_TTL_MS);
  const refreshExpiresAt = new Date(now.getTime() + MOBILE_REFRESH_TOKEN_TTL_MS);
  const tokens = createTokenPair();
  const session = await db.mobileRefreshSession.create({
    data: {
      userId,
      tokenHash: tokens.tokenHash,
      accessTokenHash: tokens.accessTokenHash,
      expiresAt: refreshExpiresAt,
      accessExpiresAt: expiresAt,
      deviceLabel,
    },
  });

  return { sessionId: session.id, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt, refreshExpiresAt };
}

export async function rotateMobileRefreshToken(db: PrismaClient, refreshToken: string): Promise<MobileSessionTokens | null> {
  if (!refreshToken.startsWith(REFRESH_TOKEN_PREFIX)) return null;

  const now = new Date();
  const expiresAt = new Date(now.getTime() + MOBILE_ACCESS_TOKEN_TTL_MS);
  const refreshExpiresAt = new Date(now.getTime() + MOBILE_REFRESH_TOKEN_TTL_MS);
  const oldTokenHash = hashMobileToken(refreshToken);
  const tokens = createTokenPair();

  return db.$transaction(async (tx) => {
    // Look up revoked sessions too: their reuse is a replay signal that must
    // invalidate the active branch, not merely fail this individual request.
    const current = await tx.mobileRefreshSession.findUnique({
      where: { tokenHash: oldTokenHash },
    });
    if (!current || current.revokedAt !== null || current.expiresAt <= now) {
      if (current) {
        await tx.mobileRefreshSession.updateMany({
          where: { userId: current.userId, familyId: current.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
      }
      return null;
    }

    // The conditional update is the replay guard: only one concurrent refresh can revoke this token.
    const revoked = await tx.mobileRefreshSession.updateMany({
      where: { id: current.id, revokedAt: null },
      data: { revokedAt: now, rotatedAt: now },
    });
    if (revoked.count !== 1) {
      // A competing rotation won. Revoking the family makes the losing request
      // a replay event and prevents the newly created descendant from surviving.
      await tx.mobileRefreshSession.updateMany({
        where: { userId: current.userId, familyId: current.familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      return null;
    }

    const session = await tx.mobileRefreshSession.create({
      data: {
        userId: current.userId,
        familyId: current.familyId,
        parentSessionId: current.id,
        tokenHash: tokens.tokenHash,
        accessTokenHash: tokens.accessTokenHash,
        expiresAt: refreshExpiresAt,
        accessExpiresAt: expiresAt,
        deviceLabel: current.deviceLabel,
      },
    });
    return { sessionId: session.id, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt, refreshExpiresAt };
  });
}

export async function validateMobileAccessToken(db: PrismaClient, accessToken: string) {
  if (!accessToken.startsWith(ACCESS_TOKEN_PREFIX)) return null;

  const now = new Date();
  const session = await db.mobileRefreshSession.findFirst({
    where: {
      accessTokenHash: hashMobileToken(accessToken),
      revokedAt: null,
      accessExpiresAt: { gt: now },
      expiresAt: { gt: now },
    },
    include: { user: true },
  });
  if (!session) return null;

  return { session, user: session.user };
}

/** Revokes only the currently valid mobile session represented by this access token. */
export async function revokeMobileSessionByAccessToken(db: PrismaClient, accessToken: string): Promise<boolean> {
  if (!accessToken.startsWith(ACCESS_TOKEN_PREFIX)) return false;

  const now = new Date();
  const revoked = await db.mobileRefreshSession.updateMany({
    where: {
      accessTokenHash: hashMobileToken(accessToken),
      revokedAt: null,
      accessExpiresAt: { gt: now },
      expiresAt: { gt: now },
    },
    data: { revokedAt: now },
  });
  return revoked.count === 1;
}
