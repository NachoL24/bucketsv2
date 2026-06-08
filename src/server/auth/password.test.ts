import { describe, it, expect } from "vitest";

import { hashPassword, verifyPassword } from "./password";

describe("password hashing (argon2id)", () => {
  const plain = "supersecret123";

  it("produce un hash distinto del texto plano", async () => {
    const hash = await hashPassword(plain);
    expect(hash).not.toBe(plain);
    // argon2id codifica el algoritmo en el prefijo del hash
    expect(hash).toMatch(/^\$argon2id\$/);
  });

  it("verifica una password correcta", async () => {
    const hash = await hashPassword(plain);
    expect(await verifyPassword(hash, plain)).toBe(true);
  });

  it("rechaza una password incorrecta", async () => {
    const hash = await hashPassword(plain);
    expect(await verifyPassword(hash, "wrong")).toBe(false);
  });
});
