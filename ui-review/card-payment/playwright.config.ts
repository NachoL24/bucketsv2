import { defineConfig } from "@playwright/test";
const testDatabase = "postgresql://buckets:buckets@127.0.0.1:5432/buckets_test?schema=public";
export default defineConfig({
  testDir: "../../e2e", testMatch: "card-payment.spec.ts", workers: 1, timeout: 60000,
  use: { contextOptions: { reducedMotion: "reduce" }, baseURL: "http://127.0.0.1:3139", trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: [
    { command: "npm run start -- -p 3139", cwd: "../..", url: "http://127.0.0.1:3139/login", timeout: 120000,
      env: { DATABASE_URL: testDatabase, DATABASE_DIRECT_URL: testDatabase, AUTH_SECRET: "synthetic-card-payment-only-not-for-deployment", NEXTAUTH_URL: "http://127.0.0.1:3139", AUTH_URL: "http://127.0.0.1:3139", AUTH_TRUST_HOST: "true" } },
    { command: "npx vite --config ui-review/card-payment/vite.config.ts", cwd: "../..", url: "http://127.0.0.1:3140", timeout: 60000 },
  ],
});
