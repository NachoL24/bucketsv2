import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TRPCError } from "@trpc/server";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";

async function publicCaller() {
  // signup es público: no necesita sesión.
  const ctx = await createTRPCContext({ session: null });
  return appRouter.createCaller(ctx);
}

async function authedCaller(userId: string) {
  const ctx = await createTRPCContext({
    session: { user: { id: userId }, expires: "2099-01-01" },
  });
  return appRouter.createCaller(ctx);
}

describe("user.signup", () => {
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(async () => {
    vi.stubEnv("BUCKETS_ALLOW_PUBLIC_SIGNUP", "true");
    // DB de test aislada (buckets_test): limpiamos en orden de FK antes de cada caso.
    await resetDb();
  });

  it("crea un usuario con la password hasheada (nunca en texto plano)", async () => {
    const api = await publicCaller();
    const plain = "supersecret123";

    await api.user.signup({
      email: "nacho@buckets.app",
      password: plain,
      displayName: "Nacho",
    });

    const user = await db.user.findUniqueOrThrow({
      where: { email: "nacho@buckets.app" },
    });
    expect(user.passwordHash).not.toBe(plain);
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.displayName).toBe("Nacho");
  });

  it("rechaza un email duplicado con CONFLICT", async () => {
    const api = await publicCaller();
    await api.user.signup({ email: "dup@buckets.app", password: "supersecret123" });

    await expect(
      api.user.signup({ email: "dup@buckets.app", password: "otrapass123" }),
    ).rejects.toThrow(TRPCError);
  });
});

describe("user.setFxRate", () => {
  beforeEach(resetDb);

  it("setFxRate guarda la cotización de referencia y overview la devuelve", async () => {
    const u = await db.user.create({
      data: { email: "fx@buckets.app", passwordHash: "x" },
    });
    const api = await authedCaller(u.id);
    await api.user.setFxRate({ rate: "1350" });
    const o = await api.overview.get();
    expect(o.fxRateUsdArs).toBe("1350");
  });
});
