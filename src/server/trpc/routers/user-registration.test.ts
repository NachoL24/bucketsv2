import { afterEach, describe, expect, it, vi } from "vitest";

import { hashPassword } from "@/server/auth/password";
import type { Context } from "../context";
import { userRouter } from "./user";

vi.mock("@/server/auth/password", () => ({
  hashPassword: vi.fn(async () => "hashed-for-test"),
}));

const input = { email: "test@example.com", password: "test-password" };

function setup() {
  const findUnique = vi.fn(async () => null);
  const create = vi.fn(async () => ({ id: "new-user", email: input.email, passwordHash: "hashed-for-test" }));
  const db = { user: { findUnique, create } } as unknown as Context["db"];
  return { caller: userRouter.createCaller({ db, session: null }), findUnique, create };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("public registration", () => {
  it.each([undefined, "false", "TRUE", "1", "true "])("rejects signup before DB access or hashing when setting is %s", async (value) => {
    vi.stubEnv("BUCKETS_ALLOW_PUBLIC_SIGNUP", value);
    const { caller, findUnique, create } = setup();
    await expect(caller.signup(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(findUnique).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(hashPassword).not.toHaveBeenCalled();
  });

  it("creates an account only when explicitly enabled and never returns the hash", async () => {
    vi.stubEnv("BUCKETS_ALLOW_PUBLIC_SIGNUP", "true");
    const { caller, create } = setup();
    await expect(caller.signup(input)).resolves.toEqual({ id: "new-user", email: input.email });
    expect(create).toHaveBeenCalledOnce();
  });
});
