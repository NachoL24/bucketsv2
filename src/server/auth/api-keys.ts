import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

const API_KEY_PREFIX = "bkt_live_";

export function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex");
}

export function generateApiKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const entropy = randomBytes(24).toString("hex");
  const rawKey = `${API_KEY_PREFIX}${entropy}`;
  const keyPrefix = rawKey.slice(0, 14);
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export async function createApiKey(
  db: PrismaClient,
  userId: string,
  name: string,
  expiresAt?: Date | null,
) {
  const { rawKey, keyPrefix, keyHash } = generateApiKey();

  const apiKey = await db.apiKey.create({
    data: {
      userId,
      name,
      keyPrefix,
      keyHash,
      expiresAt: expiresAt ?? null,
    },
  });

  return { apiKey, rawKey };
}

export async function validateApiKey(db: PrismaClient, rawKey: string) {
  if (!rawKey || !rawKey.startsWith(API_KEY_PREFIX)) {
    return null;
  }

  const keyHash = hashApiKey(rawKey);
  const keyRecord = await db.apiKey.findUnique({
    where: { keyHash },
    include: { user: true },
  });

  if (!keyRecord || !keyRecord.user) {
    return null;
  }

  if (keyRecord.expiresAt && keyRecord.expiresAt < new Date()) {
    return null;
  }

  // Update lastUsedAt asynchronously without blocking the response
  db.apiKey.update({
    where: { id: keyRecord.id },
    data: { lastUsedAt: new Date() },
  }).catch(() => {
    // ignore background update error
  });

  return {
    apiKey: keyRecord,
    user: keyRecord.user,
  };
}
