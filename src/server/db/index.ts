import { PrismaClient } from "@prisma/client";

// Singleton de Prisma. En dev, Next.js recarga módulos en cada cambio (HMR);
// sin este guard se crearían decenas de conexiones. Ver docs/tech/02-hito-0-bootstrap.md §2.2.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // Query/error rendering may include full invocation arguments. Application
    // boundaries emit allowlisted event codes rather than SQL/financial data.
    log: [],
    errorFormat: "minimal",
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
