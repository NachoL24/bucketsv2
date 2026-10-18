import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  // Match the automatic JSX runtime used by Next.js and Vite.
  esbuild: { jsx: "automatic" },
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    // Los tests de integración comparten una sola DB (buckets_test) y hacen
    // deleteMany global en beforeEach. Corremos los archivos en SERIE para que
    // no se pisen entre sí (un archivo limpiando la tabla mientras otro escribe).
    fileParallelism: false,
    // Solo tests unitarios/integración en src. Los E2E (.spec.ts en /e2e) los corre Playwright.
    include: ["src/**/*.test.{ts,tsx}"],
    // Los tests corren contra una DB de test AISLADA, nunca contra buckets_dev.
    // Ver docs/tech/02-hito-0-bootstrap.md (Bloque 3) y §7.0 del spec.
    env: {
      AUTH_SECRET: "isolated-test-only-auth-secret-not-for-deployment",
      AUTH_RATE_LIMIT_PROXY_SECRET: "",
      DATABASE_URL:
        "postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public",
      DATABASE_DIRECT_URL:
        "postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public",
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
