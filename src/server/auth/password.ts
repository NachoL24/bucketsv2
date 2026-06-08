import argon2 from "argon2";

// Hasheo de passwords con argon2id (resistente a GPU y side-channels).
// argon2.verify devuelve false ante mismatch (no lanza), por eso no envolvemos en try/catch.
export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

export async function verifyPassword(
  hash: string,
  plain: string,
): Promise<boolean> {
  return argon2.verify(hash, plain);
}
