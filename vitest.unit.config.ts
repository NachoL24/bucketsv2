import { readFileSync } from "node:fs";
import { configDefaults, defineConfig } from "vitest/config";
import shared from "./vitest.config";

const postgresFiles = readFileSync(
  new URL("./scripts/postgres-vitest-files.txt", import.meta.url), "utf8",
).trim().split(/\r?\n/);

export default defineConfig({
  ...shared,
  test: {
    ...shared.test,
    exclude: [
      ...configDefaults.exclude,
      "src/**/*.integration.test.{ts,tsx}",
      "src/app/oauth/oauth-browser.test.tsx",
      // Vitest exclude entries are globs. Escape literal brackets in Next.js route names.
      ...postgresFiles.map(path => path.replace(/[\[\]]/g, bracket => "\\" + bracket)),
    ],
    // Do not use any real database, including when running outside CI.
    env: {
      ...shared.test?.env,
      DATABASE_URL: "postgresql://buckets:buckets@127.0.0.1:1/buckets_test",
      DATABASE_DIRECT_URL: "postgresql://buckets:buckets@127.0.0.1:1/buckets_test",
    },
  },
});
