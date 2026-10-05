import React from "react";
Object.assign(globalThis, { React });
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), cookie: "", listGrants: vi.fn() }));
vi.mock("@/server/auth", () => ({ auth: mocks.auth }));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => mocks.cookie ? { value: mocks.cookie } : undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/server/oauth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/oauth")>(), listOAuthGrants: mocks.listGrants,
}));
import ConsentPage from "./consent/page";
import ConnectionsPage from "./connections/page";
import { createConsentRequest } from "@/server/oauth/http";

const session = { user: { id: "user-1", email: "owner@example.com" } };
function pending(scope: string) {
  return createConsentRequest(new URLSearchParams({
    client_id: "chatgpt-buckets", redirect_uri: "https://chatgpt.com/callback", response_type: "code",
    resource: "https://buckets.example/api/mcp", scope,
    code_challenge_method: "S256", code_challenge: "A".repeat(43), state: "test-state",
  }).toString(), session.user.id);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OAUTH_MCP_ISSUER", "https://buckets.example");
  vi.stubEnv("OAUTH_MCP_CLIENT_ID", "chatgpt-buckets");
  vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", "https://chatgpt.com/callback");
  vi.stubEnv("AUTH_SECRET", "test-session-secret");
  mocks.auth.mockResolvedValue(session);
  mocks.cookie = "";
  mocks.listGrants.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

describe("OAuth consent UI", () => {
  it("shows the current account, read/write permissions and explicit allow/deny form", async () => {
    mocks.cookie = pending("buckets:read buckets:write");
    const html = renderToStaticMarkup(await ConsentPage());
    expect(html).toContain("owner@example.com");
    expect(html).toContain("Consultar tus datos");
    expect(html).toContain("Modificar tus datos");
    expect(html).toContain('action="/oauth/authorize"');
    expect(html).toContain('method="post"');
    expect(html).toContain('name="csrf"');
    expect(html).toContain('value="allow"');
    expect(html).toContain('value="deny"');
    expect(html).not.toContain('name="redirect_uri"');
    expect(html).not.toContain("test-state");
  });

  it("never implies write access for a read-only authorization", async () => {
    mocks.cookie = pending("buckets:read");
    const html = renderToStaticMarkup(await ConsentPage());
    expect(html).toContain("Consultar tus datos");
    expect(html).not.toContain("Modificar tus datos");
  });

  it.each(["missing", "changed-user", "invalid-cookie"])("handles interrupted %s consent without an approval form", async (flow) => {
    if (flow === "changed-user") { mocks.cookie = pending("buckets:read"); mocks.auth.mockResolvedValue({ user: { id: "user-2" } }); }
    if (flow === "invalid-cookie") mocks.cookie = "invalid.payload";
    const html = renderToStaticMarkup(await ConsentPage());
    expect(html).toContain("La solicitud de conexión venció");
    expect(html).not.toContain("<form");
  });
});

describe("OAuth connections UI", () => {
  it("returns to connections after login when the user is signed out", async () => {
    mocks.auth.mockResolvedValue(null);
    await expect(ConnectionsPage()).rejects.toThrow("REDIRECT:/login?callbackUrl=%2Foauth%2Fconnections");
    expect(mocks.listGrants).not.toHaveBeenCalled();
  });

  it("renders a clear empty state", async () => {
    expect(renderToStaticMarkup(await ConnectionsPage())).toContain("No tienes conexiones activas");
    expect(mocks.listGrants).toHaveBeenCalledWith({}, "user-1");
  });

  it("renders only active grants returned for the session, with a protected revocation form", async () => {
    mocks.listGrants.mockResolvedValue([{
      id: "grant-1", clientId: "chatgpt-buckets", resource: "https://buckets.example/api/mcp",
      scopes: ["buckets:read"], createdAt: new Date("2026-10-01"), lastUsedAt: null,
      expiresAt: new Date("2026-11-01"),
    }]);
    const html = renderToStaticMarkup(await ConnectionsPage());
    expect(html).toContain("consultar datos");
    expect(html).not.toContain("Permisos: modificar datos");
    expect(html).toContain('action="/oauth/connections/revoke"');
    expect(html).toContain('name="grant_id" value="grant-1"');
    expect(html).toContain('name="csrf"');
    expect(html).toContain("Revocar conexión");
  });
});
