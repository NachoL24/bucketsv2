import { describe, it, expect } from "vitest";

import { router, protectedProcedure } from "./trpc";
import { createTRPCContext } from "./context";

// Router de prueba: ejercita el middleware de auth aislado, sin depender de
// ningún router de dominio todavía.
const testRouter = router({
  whoami: protectedProcedure.query(({ ctx }) => ctx.session.user.id),
});

describe("protectedProcedure", () => {
  it("rechaza con UNAUTHORIZED si no hay sesión", async () => {
    const ctx = await createTRPCContext({ session: null });
    const caller = testRouter.createCaller(ctx);

    await expect(caller.whoami()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("deja pasar y expone session.user.id si hay sesión", async () => {
    const ctx = await createTRPCContext({
      session: { user: { id: "user-123" }, expires: "2099-01-01" },
    });
    const caller = testRouter.createCaller(ctx);

    await expect(caller.whoami()).resolves.toBe("user-123");
  });
});
