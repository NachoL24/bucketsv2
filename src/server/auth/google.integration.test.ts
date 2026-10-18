import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { hashPassword } from "./password";
const jar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));
import { createGoogleLinkIntent, resolveGoogleUser } from "./google";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const profile = { sub: "integration-google-subject", email: "google-test@example.com", email_verified: true };

beforeEach(async () => { vi.clearAllMocks(); jar.get.mockReturnValue(undefined); await resetDb(); });
async function fixture() {
  const user = await db.user.create({ data: { email: profile.email, passwordHash: await hashPassword("test-password-123") } });
  const bucket = await db.bucket.create({ data: { userId: user.id, name: "Existing savings", currency: "ARS" } });
  await createGoogleLinkIntent(user);
  const token = jar.set.mock.calls.at(-1)![1];
  jar.get.mockReturnValue({ value: token });
  return { user, bucket, token };
}

describe("Google binding database invariants", () => {
  it("links and signs in as the original UUID without duplicating users or moving data", async () => {
    const { user, bucket } = await fixture();
    expect((await resolveGoogleUser(profile, profile.sub))?.id).toBe(user.id);
    jar.get.mockReturnValue(undefined);
    expect((await resolveGoogleUser(profile, profile.sub))?.id).toBe(user.id);
    expect(await db.user.count()).toBe(1);
    expect((await db.bucket.findUniqueOrThrow({ where: { id: bucket.id } })).userId).toBe(user.id);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash).toBe(user.passwordHash);
  });
  it("allows only one concurrent consumption and rejects replay", async () => {
    await fixture();
    const results = await Promise.all([resolveGoogleUser(profile, profile.sub), resolveGoogleUser(profile, profile.sub)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await resolveGoogleUser(profile, profile.sub)).toBeNull();
    expect(await db.googleIdentity.count()).toBe(1);
  });
  it("serializes repeated initiation, retaining one active intent", async () => {
    const { user } = await fixture();
    await Promise.all([createGoogleLinkIntent(user), createGoogleLinkIntent(user)]);
    expect(await db.googleLinkIntent.count({ where: { userId: user.id } })).toBe(1);
  });
  it("rejects a password rotated after the proof was issued", async () => {
    const { user, token } = await fixture();
    await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword("different-pass-123") } });
    expect(await resolveGoogleUser(profile, profile.sub)).toBeNull();
    expect(await db.googleIdentity.count()).toBe(0);
    expect(await db.googleLinkIntent.findUnique({ where: { tokenHash: digest(token) } })).toBeNull();
  });
  it("database unique constraints prohibit reassignment or second identity", async () => {
    const { user } = await fixture();
    await resolveGoogleUser(profile, profile.sub);
    const other = await db.user.create({ data: { email: "other@example.com", passwordHash: user.passwordHash } });
    await expect(db.googleIdentity.create({ data: { subject: profile.sub, userId: other.id } })).rejects.toMatchObject({ code: "P2002" });
    await expect(db.googleIdentity.create({ data: { subject: "another-subject", userId: user.id } })).rejects.toMatchObject({ code: "P2002" });
  });
});
