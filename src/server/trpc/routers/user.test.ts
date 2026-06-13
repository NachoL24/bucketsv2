import { describe, it, expect, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";

import { appRouter } from "@/server/trpc/router";
import { createTRPCContext } from "@/server/trpc/context";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";

async function caller() {
  // signup es público: no necesita sesión.
  const ctx = await createTRPCContext({ session: null });
  return appRouter.createCaller(ctx);
}

describe("user.signup", () => {
  beforeEach(async () => {
    // DB de test aislada (buckets_test): limpiamos en orden de FK antes de cada caso.
    await resetDb();
  });

  it("crea un usuario con la password hasheada (nunca en texto plano)", async () => {
    const api = await caller();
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
    const api = await caller();
    await api.user.signup({ email: "dup@buckets.app", password: "supersecret123" });

    await expect(
      api.user.signup({ email: "dup@buckets.app", password: "otrapass123" }),
    ).rejects.toThrow(TRPCError);
  });
});
