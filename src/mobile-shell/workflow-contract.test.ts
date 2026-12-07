import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("Mobile Shell CI/CD Workflow Contract", () => {
  const projectRoot = path.resolve(__dirname, "../..");
  const workflowPath = path.join(
    projectRoot,
    ".github/workflows/build-capacitor-android.yml"
  );

  it("builds the mobile shell bundle after npm ci and before npx cap sync android in build-capacitor-android.yml", () => {
    expect(
      fs.existsSync(workflowPath),
      `Workflow file must exist at ${workflowPath}`
    ).toBe(true);

    const workflowContent = fs.readFileSync(workflowPath, "utf-8");
    const npmCiIndex = workflowContent.indexOf("npm ci");
    const buildMobileShellIndex = workflowContent.indexOf("npm run build:mobile-shell");
    const capSyncIndex = workflowContent.indexOf("npx cap sync android");

    expect(
      npmCiIndex,
      "Workflow must contain 'npm ci' step"
    ).toBeGreaterThan(-1);

    expect(
      capSyncIndex,
      "Workflow must contain 'npx cap sync android' step"
    ).toBeGreaterThan(-1);

    expect(
      buildMobileShellIndex,
      "Workflow must contain 'npm run build:mobile-shell' step"
    ).toBeGreaterThan(-1);

    expect(
      buildMobileShellIndex,
      "'npm run build:mobile-shell' must appear after 'npm ci'"
    ).toBeGreaterThan(npmCiIndex);

    expect(
      buildMobileShellIndex,
      "'npm run build:mobile-shell' must appear before 'npx cap sync android'"
    ).toBeLessThan(capSyncIndex);
  });

  it("passes VITE_MOBILE_API_BASE_URL staging endpoint during mobile shell build", () => {
    const workflowContent = fs.readFileSync(workflowPath, "utf-8");
    expect(workflowContent).toMatch(/VITE_MOBILE_API_BASE_URL:\s*https:\/\/buckets-staging\.zaosx\.com/);
  });

  it("builds the APK only when manually dispatched", () => {
    const workflowContent = fs.readFileSync(workflowPath, "utf-8");
    const triggerBlock = workflowContent.match(/^on:[ \t]*\r?\n((?:[ \t]+[^\r\n]*\r?\n)*)/m)?.[1];
    const events = [...(triggerBlock ?? "").matchAll(/^ {2}([\w-]+):/gm)].map(
      ([, event]) => event
    );

    expect(events).toEqual(["workflow_dispatch"]);
  });
});
