import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabled: true,
  auth: vi.fn(),
  signIn: vi.fn(),
  redirect: vi.fn((url: string) => { throw new Error(`redirect:${url}`); }),
  clearGoogleLinkIntentCookie: vi.fn(),
  createGoogleLinkIntent: vi.fn(),
  verifyLinkCredentials: vi.fn(),
  db: { $transaction: vi.fn() },
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/server/auth", () => ({ auth: mocks.auth, signIn: mocks.signIn }));
vi.mock("@/server/db", () => ({ db: mocks.db }));
vi.mock("@/server/auth/google", () => ({
  googleEnabled: () => mocks.enabled,
  clearGoogleLinkIntentCookie: mocks.clearGoogleLinkIntentCookie,
  createGoogleLinkIntent: mocks.createGoogleLinkIntent,
  verifyLinkCredentials: mocks.verifyLinkCredentials,
}));
import { startGoogleSignIn } from "./actions";

function loginForm(callbackUrl?: string | Blob) {
  const form = new FormData();
  if (callbackUrl !== undefined) form.set("callbackUrl", callbackUrl);
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enabled = true;
  mocks.signIn.mockResolvedValue(undefined);
  mocks.clearGoogleLinkIntentCookie.mockResolvedValue(undefined);
});

describe("Google login OAuth continuation", () => {
  it.each([
    "/oauth/authorize?client_id=client&redirect_uri=https%3A%2F%2Fclient.example%2Fcallback&state=a%2Bb",
    "/oauth/connections",
  ])("resumes the allowed OAuth return without creating a linking intent: %s", async (callbackUrl) => {
    await startGoogleSignIn(loginForm(callbackUrl));
    expect(mocks.signIn).toHaveBeenCalledWith("google", { redirectTo: callbackUrl });
    expect(mocks.clearGoogleLinkIntentCookie).toHaveBeenCalledOnce();
    expect(mocks.clearGoogleLinkIntentCookie.mock.invocationCallOrder[0]).toBeLessThan(mocks.signIn.mock.invocationCallOrder[0]);
    expect(mocks.createGoogleLinkIntent).not.toHaveBeenCalled();
    expect(mocks.verifyLinkCredentials).not.toHaveBeenCalled();
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    "https://evil.example/oauth/authorize",
    "//evil.example/oauth/authorize",
    "/\\evil.example/oauth/authorize",
    "javascript:alert(1)",
    "/oauth/authorize/../../api/auth/signout",
    "/other-page",
  ])("revalidates the untrusted form callback and defaults home: %s", async (callbackUrl) => {
    await startGoogleSignIn(loginForm(callbackUrl));
    expect(mocks.signIn).toHaveBeenCalledWith("google", { redirectTo: "/" });
  });

  it("rejects a file submitted as callbackUrl", async () => {
    await startGoogleSignIn(loginForm(new Blob(["/oauth/connections"])));
    expect(mocks.signIn).toHaveBeenCalledWith("google", { redirectTo: "/" });
  });

  it("does not initiate Google login when runtime credentials are absent", async () => {
    mocks.enabled = false;
    await expect(startGoogleSignIn(loginForm("/oauth/connections"))).rejects.toThrow("redirect:/login");
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.clearGoogleLinkIntentCookie).not.toHaveBeenCalled();
    expect(mocks.createGoogleLinkIntent).not.toHaveBeenCalled();
  });
});
