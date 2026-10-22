import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "../../e2e", testMatch: "contact-scoped-settlement.spec.ts", workers: 1,
  timeout: 60000, use: { baseURL: "http://127.0.0.1:3139", trace: "retain-on-failure", screenshot: "only-on-failure" },
});
