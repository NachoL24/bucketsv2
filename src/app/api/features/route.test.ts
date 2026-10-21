import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  handlers: vi.fn(),
  operation: vi.fn(),
}));
vi.mock("@/server/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/trpc/request-context", () => ({
  createTRPCRequestContext: mocks.context,
}));
vi.mock("@/server/features/registry", () => ({
  featureHandlers: mocks.handlers,
}));
import { POST } from "./route";
const request = (
  headers: Record<string, string> = {},
  body: unknown = { operation: "history", input: { userId: "attacker" } },
) =>
  new Request("https://app.test/api/features", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_URL", "");
  vi.stubEnv("NEXTAUTH_URL", "");
  mocks.context.mockResolvedValue({
    db: "database",
    session: { user: { id: "owner" } },
  });
  mocks.handlers.mockReturnValue({ history: mocks.operation });
  mocks.operation.mockResolvedValue({ rows: [] });
});
it("requires a session and enforces cookie origin even with a non-Bearer Authorization header", async () => {
  expect((await POST(request())).status).toBe(403);
  expect(
    (
      await POST(
        request({
          authorization: "Basic ignored",
          origin: "https://evil.test",
        }),
      )
    ).status,
  ).toBe(403);
  expect(mocks.operation).not.toHaveBeenCalled();
  mocks.context.mockResolvedValue({ session: null });
  expect((await POST(request({ origin: "https://app.test" }))).status).toBe(
    401,
  );
});
it("uses authenticated identity, supports native CORS, and rejects prototype/oversized operations", async () => {
  const reply = await POST(
    request({
      authorization: "Bearer bkt_mobile_at_synthetic",
      origin: "https://localhost",
    }),
  );
  expect(reply.status).toBe(200);
  expect(reply.headers.get("Access-Control-Allow-Origin")).toBe(
    "https://localhost",
  );
  expect(reply.headers.get("Cache-Control")).toContain("no-store");
  expect(mocks.handlers).toHaveBeenCalledWith("database", "owner");
  expect(
    (
      await POST(
        request({ origin: "https://app.test" }, { operation: "__proto__" }),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await POST(
        request(
          { origin: "https://app.test" },
          { operation: "history", input: "x".repeat(20_000) },
        ),
      )
    ).status,
  ).toBe(413);
});
it("dispatches the FX setting through the authenticated feature-handler scope", async () => {
  const setFxRate = vi.fn().mockResolvedValue({ ok: true });
  mocks.handlers.mockReturnValue({ userSetFxRate: setFxRate });
  const reply = await POST(request(
    {
      authorization: "Bearer bkt_mobile_at_synthetic",
      origin: "https://localhost",
    },
    { operation: "userSetFxRate", input: { rate: "1250", userId: "attacker" } },
  ));

  expect(reply.status).toBe(200);
  expect(mocks.handlers).toHaveBeenCalledWith("database", "owner");
  expect(setFxRate).toHaveBeenCalledWith({ rate: "1250", userId: "attacker" });
});
it("returns reviewable domain errors and redacts unexpected auth/database failures", async () => {
  mocks.operation.mockRejectedValue(
    new TRPCError({
      code: "CONFLICT",
      message: "La regla cambió. Volvé a revisarla.",
    }),
  );
  const conflict = await POST(request({ origin: "https://app.test" }));
  expect(conflict.status).toBe(409);
  expect(await conflict.text()).toContain("La regla cambió");
  mocks.context.mockRejectedValue(new Error("secret-password connection URL"));
  const failed = await POST(request({ origin: "https://app.test" }));
  expect(failed.status).toBe(500);
  expect(await failed.text()).not.toContain("secret-password");
});

afterEach(() => vi.unstubAllEnvs());
it("uses configured public origin behind standalone/proxy and ignores forged forwarded hosts", async () => {
  vi.stubEnv("NEXTAUTH_URL", "https://app.test");
  const body = JSON.stringify({ operation: "history" });
  const reply = await POST(new Request("http://0.0.0.0:3000/api/features", { method: "POST", headers: { origin: "https://app.test", "Content-Type": "application/json" }, body }));
  expect(reply.status).toBe(200);
  const forged = await POST(new Request("http://0.0.0.0:3000/api/features", { method: "POST", headers: { origin: "https://evil.test", "x-forwarded-host": "evil.test", "Content-Type": "application/json" }, body }));
  expect(forged.status).toBe(403);
});
