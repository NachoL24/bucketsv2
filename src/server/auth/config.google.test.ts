vi.mock("@/server/security/auth-rate-limit", () => ({ checkAuthRateLimit: vi.fn().mockResolvedValue({ allowed: true }) }));
import { Auth, customFetch, raw, skipCSRFCheck, type AuthConfig } from "@auth/core";
import { decode } from "@auth/core/jwt";
import type { ResponseInternal } from "@auth/core/types";
import { generateKeyPair, SignJWT } from "jose";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveGoogleUser: vi.fn(),
  findUser: vi.fn(),
  verifyPassword: vi.fn(),
}));
vi.mock("./google", () => ({
  googleEnabled: () => true,
  resolveGoogleUser: mocks.resolveGoogleUser,
}));
vi.mock("@/server/db", () => ({ db: { user: { findUnique: mocks.findUser } } }));
vi.mock("./password", () => ({ verifyPassword: mocks.verifyPassword }));

import { authConfig } from "./config";
import { checkAuthRateLimit } from "@/server/security/auth-rate-limit";

const origin = "https://buckets.example";
const issuer = "https://accounts.google.com";
const secret = "a-test-only-auth-secret-that-is-not-used-outside-this-suite";
const user = {
  id: "a6bb9012-aa71-4099-a360-61dfc0a3e474",
  email: "Owner@example.com",
  displayName: "Buckets owner",
  passwordHash: "existing-argon2-hash",
};
let signingKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

beforeAll(async () => {
  signingKey = (await generateKeyPair("RS256")).privateKey;
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveGoogleUser.mockResolvedValue(user);
  mocks.findUser.mockResolvedValue(user);
  mocks.verifyPassword.mockResolvedValue(true);
});

function cookieHeader(response: ResponseInternal) {
  return response.cookies?.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ") ?? "";
}

function sessionCookie(response: ResponseInternal) {
  return response.cookies?.find((cookie) => cookie.name.endsWith("session-token") && cookie.value);
}

/** Mock only Google's network boundary; execute the installed Auth.js pipeline. */
async function googleCallback(options: { wrongState?: boolean; wrongNonce?: boolean; missingPkce?: boolean } = {}) {
  let nonce = "";
  const googleFetch: typeof fetch = vi.fn(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        userinfo_endpoint: `${issuer}/userinfo`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
      });
    }
    if (url === `${issuer}/token`) {
      expect(new URLSearchParams(String(init?.body)).get("code_verifier")).toBeTruthy();
      const idToken = await new SignJWT({
        email: "owner@example.com", email_verified: true,
        name: "Google profile name", nonce: options.wrongNonce ? "incorrect" : nonce,
      }).setProtectedHeader({ alg: "RS256" }).setIssuer(issuer)
        .setAudience("test-google-client").setSubject("google-subject-not-a-buckets-id")
        .setIssuedAt().setExpirationTime("5m").sign(signingKey);
      return Response.json({ access_token: "test-access-token", token_type: "Bearer", id_token: idToken });
    }
    throw new Error(`Unexpected external request: ${url}`);
  });
  const jwt = vi.fn(authConfig.callbacks.jwt);
  const config: AuthConfig & { raw: typeof raw } = {
    ...authConfig, secret, basePath: "/api/auth", trustHost: true, raw, skipCSRFCheck,
    callbacks: { ...authConfig.callbacks, jwt },
    providers: authConfig.providers.map((provider) => provider.id === "google" && (provider.type === "oidc" || provider.type === "oauth") ? {
      ...provider,
      options: { ...provider.options, clientId: "test-google-client", clientSecret: "test-client-secret", [customFetch]: googleFetch },
    } : provider),
    logger: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
  };
  const started = await Auth(new Request(`${origin}/api/auth/signin/google`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ callbackUrl: `${origin}/` }),
  }), config);
  const authorization = new URL(started.redirect!);
  nonce = authorization.searchParams.get("nonce")!;
  expect(nonce).toBeTruthy();
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorization.searchParams.get("code_challenge")).toBeTruthy();
  const state = authorization.searchParams.get("state")!;
  expect(state).toBeTruthy();
  if (options.missingPkce) started.cookies = started.cookies?.filter((cookie) => !cookie.name.includes("pkce"));
  const callbackUrl = new URL(`${origin}/api/auth/callback/google`);
  callbackUrl.searchParams.set("code", "test-authorization-code");
  callbackUrl.searchParams.set("state", options.wrongState ? "incorrect" : state);
  const finish = () => Auth(new Request(callbackUrl, { headers: { cookie: cookieHeader(started) } }), config);
  return { finish, config, jwt };
}

describe("Google callback through installed Auth.js", () => {
  it("keeps the existing Buckets UUID in the encrypted token and public session", async () => {
    const { finish, config } = await googleCallback();
    const response = await finish();
    expect(response.redirect).toBe(`${origin}/`);
    const cookie = sessionCookie(response);
    expect(cookie).toBeDefined();
    const token = await decode({ token: cookie!.value, secret, salt: cookie!.name });
    expect(token).toMatchObject({ id: user.id, sub: user.id, email: user.email, name: user.displayName });
    const session = await Auth(new Request(`${origin}/api/auth/session`, {
      headers: { cookie: cookieHeader(response) },
    }), config);
    expect(session.body).toMatchObject({ user: { id: user.id, email: user.email, name: user.displayName } });
    expect(mocks.resolveGoogleUser).toHaveBeenCalledWith(
      expect.objectContaining({ sub: "google-subject-not-a-buckets-id", email_verified: true }),
      "google-subject-not-a-buckets-id",
    );
    expect(mocks.findUser).not.toHaveBeenCalled();
  });

  it("redirects rejected Google identities without issuing a session or invoking jwt", async () => {
    mocks.resolveGoogleUser.mockResolvedValue(null);
    const { finish, jwt } = await googleCallback();
    const response = await finish();
    expect(response.redirect).toBe(`${origin}/google-link?error=link_required`);
    expect(sessionCookie(response)).toBeUndefined();
    expect(jwt).not.toHaveBeenCalled();
  });

  it.each(["wrongState", "wrongNonce", "missingPkce"] as const)("rejects %s before resolving a Buckets identity", async (failure) => {
    const { finish, jwt } = await googleCallback({ [failure]: true });
    await expect(finish()).rejects.toThrow();
    expect(mocks.resolveGoogleUser).not.toHaveBeenCalled();
    expect(jwt).not.toHaveBeenCalled();
  });
});

describe("existing password sign-in remains available", () => {
  async function passwordSignIn(password: string) {
    return Auth(new Request(`${origin}/api/auth/callback/credentials`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: user.email, password, callbackUrl: `${origin}/` }),
    }), { ...authConfig, secret, basePath: "/api/auth", trustHost: true, raw, skipCSRFCheck,
      logger: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() } });
  }

  it("uses exact existing email/password lookup and the same UUID without Google", async () => {
    const response = await passwordSignIn("existing-password");
    const cookie = sessionCookie(response);
    expect(cookie).toBeDefined();
    expect(await decode({ token: cookie!.value, secret, salt: cookie!.name })).toMatchObject({ id: user.id, sub: user.id });
    expect(mocks.findUser).toHaveBeenCalledWith({ where: { email: user.email } });
    expect(mocks.verifyPassword).toHaveBeenCalledWith(user.passwordHash, "existing-password");
    expect(mocks.resolveGoogleUser).not.toHaveBeenCalled();
  });

  it("rejects an incorrect password without resolving Google", async () => {
    mocks.verifyPassword.mockResolvedValue(false);
    await expect(passwordSignIn("incorrect-password")).rejects.toThrow();
    expect(mocks.resolveGoogleUser).not.toHaveBeenCalled();
  });

  it("does not query credentials or create a session when the shared quota denies login", async () => {
    vi.mocked(checkAuthRateLimit).mockResolvedValueOnce({ allowed: false, reason: "limited", retryAfterSeconds: 60 });
    await expect(passwordSignIn("existing-password")).rejects.toThrow();
    expect(mocks.findUser).not.toHaveBeenCalled();
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
  });
});
