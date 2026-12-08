import { defineConfig, devices } from "@playwright/test";

// E2E smoke tests. webServer levanta `next dev` automáticamente.
// Requiere browsers instalados: `npx playwright install chromium`.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
  },
  webServer: {
    command: "npm run dev",
    env: { BUCKETS_ALLOW_PUBLIC_SIGNUP: "true" },
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
