vi.mock("@/server/security/auth-rate-limit", () => ({ checkAuthRateLimit: vi.fn().mockResolvedValue({ allowed: true }) }));
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  jar: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
  db: {
    user: { findUnique: vi.fn() },
    googleIdentity: { findUnique: vi.fn(), create: vi.fn() },
    googleLinkIntent: { findUnique: vi.fn(), deleteMany: vi.fn(), create: vi.fn() },
    $queryRaw: vi.fn(), $transaction: vi.fn(),
  },
  verify: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => mocks.jar }));
vi.mock("@/server/db", () => ({ db: mocks.db }));
vi.mock("./password", () => ({ verifyPassword: mocks.verify }));
import { createGoogleLinkIntent, clearGoogleLinkIntentCookie, googleEnabled, resolveGoogleUser, verifyLinkCredentials } from "./google";
const user = { id: "existing-user", email: "owner@example.com", passwordHash: "hash", displayName: "Owner" };
const profile = { sub: "google-subject", email: "owner@example.com", email_verified: true };
const fingerprint = createHash("sha256").update(user.passwordHash).digest("hex");
const intent = () => ({ tokenHash: "hashed", userId: user.id, user, passwordFingerprint: fingerprint, expiresAt: new Date(Date.now() + 300000) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.jar.get.mockReturnValue(undefined);
  mocks.db.user.findUnique.mockResolvedValue(user);
  mocks.db.$transaction.mockImplementation(async (fn) => fn(mocks.db));
  mocks.db.googleIdentity.findUnique.mockResolvedValue(null);
  mocks.db.googleLinkIntent.findUnique.mockResolvedValue(intent());
  mocks.db.googleLinkIntent.deleteMany.mockResolvedValue({ count: 1 });
});
function withIntent() { mocks.jar.get.mockReturnValue({ value: "a".repeat(43) }); }

describe("secure Google identity binding", () => {
  it("does not create or find users from an unlinked email", async () => {
    expect(await resolveGoogleUser(profile, profile.sub)).toBeNull();
    expect(mocks.db.user.findUnique).not.toHaveBeenCalled();
    expect(mocks.db.googleIdentity.create).not.toHaveBeenCalled();
  });
  it("returns the original user on subsequent Google login, even if Google email changes", async () => {
    mocks.db.googleIdentity.findUnique.mockResolvedValue({ userId: user.id, user });
    expect(await resolveGoogleUser({ ...profile, email: "changed@example.com" }, profile.sub)).toEqual(user);
    expect(mocks.db.googleIdentity.findUnique).toHaveBeenCalledWith({ where: { subject: profile.sub }, include: { user: true } });
  });
  it.each([false, "true", undefined])("rejects non-verified email %s", async (verified) => {
    expect(await resolveGoogleUser({ ...profile, email_verified: verified }, profile.sub)).toBeNull();
    expect(mocks.db.googleIdentity.findUnique).not.toHaveBeenCalled();
  });
  it("rejects subject mismatch", async () => { expect(await resolveGoogleUser(profile, "another")).toBeNull(); });
  it("links only to the existing password-confirmed user", async () => {
    withIntent();
    expect(await resolveGoogleUser(profile, profile.sub)).toEqual(user);
    expect(mocks.db.googleIdentity.create).toHaveBeenCalledWith({ data: { subject: profile.sub, userId: user.id } });
    expect(mocks.jar.set).toHaveBeenCalledWith(expect.any(String), "", expect.objectContaining({ maxAge: 0, path: "/" }));
  });
  it.each(["expired", "password changed", "other email", "consumed", "missing", "malformed cookie", "other owner", "other identity"])("rejects %s", async (failure) => {
    withIntent();
    if (failure === "expired") mocks.db.googleLinkIntent.findUnique.mockResolvedValue({ ...intent(), expiresAt: new Date(0) });
    if (failure === "password changed") mocks.db.googleLinkIntent.findUnique.mockResolvedValue({ ...intent(), passwordFingerprint: "old" });
    if (failure === "other email") mocks.db.user.findUnique.mockResolvedValue({ ...user, email: "other@example.com" });
    if (failure === "consumed") mocks.db.googleLinkIntent.deleteMany.mockResolvedValue({ count: 0 });
    if (failure === "missing") mocks.db.googleLinkIntent.findUnique.mockResolvedValue(null);
    if (failure === "malformed cookie") mocks.jar.get.mockReturnValue({ value: "bad" });
    if (failure === "other owner") mocks.db.googleIdentity.findUnique.mockResolvedValue({ userId: "other" });
    if (failure === "other identity") mocks.db.googleIdentity.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ subject: "other" });
    expect(await resolveGoogleUser(profile, profile.sub)).toBeNull();
    expect(mocks.db.googleIdentity.create).not.toHaveBeenCalled();
  });
  it("does not reassign an already linked Google identity", async () => {
    withIntent(); mocks.db.googleIdentity.findUnique.mockResolvedValue({ userId: user.id });
    expect(await resolveGoogleUser(profile, profile.sub)).toEqual(user);
    expect(mocks.db.googleIdentity.create).not.toHaveBeenCalled();
  });
  it("stores only a hash of a high-entropy browser proof", async () => {
    await createGoogleLinkIntent(user);
    const raw = mocks.jar.set.mock.calls[0][1];
    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.db.googleLinkIntent.create.mock.calls[0][0].data.tokenHash).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(mocks.jar.set.mock.calls[0][2]).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 300 });
  });
  it("requires the existing password", async () => {
    mocks.db.user.findUnique.mockResolvedValue(user); mocks.verify.mockResolvedValue(false);
    expect(await verifyLinkCredentials(user.email, "wrong-pass", new Headers())).toBeNull();
    mocks.verify.mockResolvedValue(true);
    expect(await verifyLinkCredentials(user.email, "right-pass", new Headers())).toEqual(user);
  });
  it("clears proof cookies with Secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production"); await clearGoogleLinkIntentCookie();
    expect(mocks.jar.set).toHaveBeenCalledWith(expect.any(String), "", expect.objectContaining({ secure: true, maxAge: 0, path: "/", httpOnly: true })); vi.unstubAllEnvs();
  });
  it("is disabled unless both client values are configured", () => {
    vi.stubEnv("AUTH_GOOGLE_ID", ""); vi.stubEnv("AUTH_GOOGLE_SECRET", ""); expect(googleEnabled()).toBe(false);
    vi.stubEnv("AUTH_GOOGLE_ID", "placeholder"); expect(googleEnabled()).toBe(false);
    vi.stubEnv("AUTH_GOOGLE_SECRET", "placeholder"); expect(googleEnabled()).toBe(true); vi.unstubAllEnvs();
  });
});
