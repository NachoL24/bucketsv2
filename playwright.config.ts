import { defineConfig, devices } from "@playwright/test";

// E2E smoke tests. webServer levanta `next dev` automáticamente.
// Requiere browsers instalados: `npx playwright install chromium`.
const localOrigin = "http://localhost:3100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? localOrigin,
    trace: "on-first-retry",
  },
  webServer: {
    command: "npm run dev -- --hostname localhost --port 3100",
    env: {
      BUCKETS_ALLOW_PUBLIC_SIGNUP: "true",
      BUCKETS_E2E_SERVER: "true",
      AUTH_URL: localOrigin,
      NEXTAUTH_URL: localOrigin,
    },
    url: localOrigin,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
