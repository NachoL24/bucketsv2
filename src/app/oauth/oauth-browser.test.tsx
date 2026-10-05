import React from "react";
import { createServer, type Server } from "node:http";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

Object.assign(globalThis, { React });
const mocks = vi.hoisted(() => ({
  cookies: new Map<string, string>(), auth: vi.fn(), createCode: vi.fn(), revokeGrant: vi.fn(), listGrants: vi.fn(),
}));
vi.mock("@/server/auth", () => ({ auth: mocks.auth }));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => {
  const value = mocks.cookies.get(name);
  return value === undefined ? undefined : { value };
} }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a> }));
vi.mock("@/server/oauth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/oauth")>(),
  createAuthorizationCode: mocks.createCode, revokeOAuthGrant: mocks.revokeGrant, listOAuthGrants: mocks.listGrants,
}));

import nextConfig from "../../../next.config";
import { GET as authorize, POST as consent } from "./authorize/route";
import { POST as revoke } from "./connections/revoke/route";
import ConsentPage from "./consent/page";
import ConnectionsPage from "./connections/page";

// Explicit opt-in: the unit-test job runs before Chromium is installed. CI runs
// this suite after installation. All sessions/storage operations are simulated.
describe.runIf(process.env.OAUTH_BROWSER_TESTS === "1")("OAuth native browser forms", () => {
  let server: Server;
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let issuer: string;
  let documentPolicy: string;
  let received: { origin: string | null; site: string | null; referer: string | null };

  beforeAll(async () => {
    const rules = await nextConfig.headers!();
    documentPolicy = rules.find((rule) => rule.source === "/oauth/:path*")!.headers.find((header) => header.key === "Referrer-Policy")!.value;
    server = createServer(async (incoming, outgoing) => {
      try {
        mocks.cookies.clear();
        for (const pair of (incoming.headers.cookie ?? "").split(";")) {
          const separator = pair.indexOf("=");
          if (separator > -1) mocks.cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1));
        }
        const url = new URL(incoming.url!, issuer);
        if (incoming.method === "GET" && ["/oauth/consent", "/oauth/connections"].includes(url.pathname)) {
          const component = url.pathname === "/oauth/consent" ? await ConsentPage() : await ConnectionsPage();
          outgoing.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": documentPolicy });
          outgoing.end(renderToStaticMarkup(component));
          return;
        }
        if (url.pathname === "/callback") { outgoing.end("Synthetic callback"); return; }
        const headers = new Headers();
        for (const [key, value] of Object.entries(incoming.headers)) {
          if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(",") : value);
        }
        const chunks: Buffer[] = [];
        for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
        const request = new Request(url, { method: incoming.method, headers,
          ...(incoming.method === "POST" ? { body: Buffer.concat(chunks).toString() } : {}),
        });
        if (incoming.method === "POST") received = {
          origin: headers.get("origin"), site: headers.get("sec-fetch-site"), referer: headers.get("referer"),
        };
        const response = incoming.method === "GET" ? await authorize(request)
          : url.pathname === "/oauth/connections/revoke" ? await revoke(request) : await consent(request);
        outgoing.statusCode = response.status;
        response.headers.forEach((value, key) => outgoing.setHeader(key, value));
        outgoing.end(await response.text());
      } catch { outgoing.writeHead(500); outgoing.end("Synthetic harness failure"); }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    issuer = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    browser = await chromium.launch({ ...(process.env.OAUTH_BROWSER_CHANNEL ? { channel: process.env.OAUTH_BROWSER_CHANNEL } : {}) });
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubEnv("OAUTH_MCP_ISSUER", issuer);
    vi.stubEnv("OAUTH_MCP_CLIENT_ID", "synthetic-client");
    vi.stubEnv("OAUTH_MCP_REDIRECT_URIS", `${issuer}/callback`);
    vi.stubEnv("AUTH_SECRET", "synthetic-browser-test-secret");
    mocks.auth.mockResolvedValue({ user: { id: "synthetic-user", email: "synthetic@example.com" } });
    mocks.createCode.mockResolvedValue({ code: "synthetic-code" });
    mocks.revokeGrant.mockResolvedValue(true);
    mocks.listGrants.mockResolvedValue([{
      id: "synthetic-grant", clientId: "synthetic-client", scopes: ["buckets:read"],
      createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), lastUsedAt: null,
    }]);
    context = await browser.newContext();
    page = await context.newPage();
  });
  afterEach(async () => { await context?.close(); vi.unstubAllEnvs(); });
  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function begin() {
    const query = new URLSearchParams({ client_id: "synthetic-client", redirect_uri: `${issuer}/callback`,
      response_type: "code", resource: `${issuer}/api/mcp`, scope: "buckets:read buckets:write",
      code_challenge_method: "S256", code_challenge: "A".repeat(43), state: "synthetic-state",
    });
    await page.goto(`${issuer}/oauth/authorize?${query}`);
    await page.getByRole("button", { name: "Autorizar conexión" }).waitFor();
  }

  it("submits consent with canonical Origin and no path/query referrer", async () => {
    await begin();
    const response = page.waitForResponse((response) => response.url() === `${issuer}/oauth/authorize` && response.request().method() === "POST");
    await page.getByRole("button", { name: "Autorizar conexión" }).click();
    expect((await response).status()).toBe(303);
    expect(received).toEqual({ origin: issuer, site: "same-origin", referer: `${issuer}/` });
    expect(mocks.createCode).toHaveBeenCalledOnce();
  });

  it("submits the revocation form with canonical Origin and bound CSRF", async () => {
    await page.goto(`${issuer}/oauth/connections`);
    const response = page.waitForResponse((response) => response.url() === `${issuer}/oauth/connections/revoke`);
    await page.getByRole("button", { name: "Revocar conexión" }).click();
    expect((await response).status()).toBe(303);
    expect(received).toEqual({ origin: issuer, site: "same-origin", referer: `${issuer}/` });
    expect(mocks.revokeGrant).toHaveBeenCalledWith({}, "synthetic-user", "synthetic-grant");
  });

  it.each(["consent", "revocation"])("still rejects a tampered %s form nonce", async (flow) => {
    if (flow === "consent") await begin(); else await page.goto(`${issuer}/oauth/connections`);
    await page.locator('input[name="csrf"]').evaluate((element) => { (element as HTMLInputElement).value = "invalid-csrf"; });
    const response = page.waitForResponse((response) => response.request().method() === "POST");
    await page.getByRole("button", { name: flow === "consent" ? "Autorizar conexión" : "Revocar conexión" }).click();
    expect((await response).status()).toBe(403);
    expect(mocks.createCode).not.toHaveBeenCalled();
    expect(mocks.revokeGrant).not.toHaveBeenCalled();
  });

  it.each(["consent", "revocation"])("reproduces the old %s policy failure without relaxing null-Origin rejection", async (flow) => {
    const policy = documentPolicy;
    documentPolicy = "no-referrer";
    try {
      if (flow === "consent") await begin(); else await page.goto(`${issuer}/oauth/connections`);
      const response = page.waitForResponse((response) => response.request().method() === "POST");
      await page.getByRole("button", { name: flow === "consent" ? "Autorizar conexión" : "Revocar conexión" }).click();
      expect((await response).status()).toBe(403);
      expect(received).toEqual({ origin: "null", site: "same-origin", referer: null });
      expect(mocks.createCode).not.toHaveBeenCalled();
      expect(mocks.revokeGrant).not.toHaveBeenCalled();
    } finally { documentPolicy = policy; }
  });
});
