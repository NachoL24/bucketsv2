/** Prisma's raw SQL calls wrap the SQLSTATE instead of returning P2034. */
export function isPrismaTransactionConflict(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  if (error.code === "P2034") return true;
  if (error.code !== "P2010" || !("meta" in error)) return false;
  const meta = error.meta;
  return !!meta && typeof meta === "object" && "code" in meta && (meta.code === "40001" || meta.code === "40P01");
}
