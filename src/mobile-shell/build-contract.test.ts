import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import capacitorConfig from "../../capacitor.config";
import packageJson from "../../package.json";
import viteConfigFn from "./vite.config";

describe("Mobile Shell Build & Packaging Contract (Local Static Bundle)", () => {
  const projectRoot = path.resolve(__dirname, "../..");
  const expectedStaticOutputDir = "dist/mobile-shell";

  describe("Capacitor configuration contract", () => {
    it("points webDir to a generated local static shell directory instead of public", () => {
      expect(capacitorConfig.webDir).not.toBe("public");
      expect(capacitorConfig.webDir).toBe(expectedStaticOutputDir);
    });

    it("contains no server.url or remote server configuration", () => {
      expect(capacitorConfig.server?.url).toBeUndefined();
      expect(capacitorConfig.server).toBeUndefined();
    });
  });

  describe("Package build script contract", () => {
    it("exposes a deterministic build:mobile-shell script in package.json", () => {
      const scripts = packageJson.scripts as Record<string, string>;
      expect(scripts).toHaveProperty("build:mobile-shell");

      const buildScript = scripts["build:mobile-shell"];
      expect(buildScript).toBeDefined();
      expect(buildScript).not.toMatch(/\bnext\s+build\b/);
      expect(buildScript).not.toMatch(/\bnext\s+start\b/);
      expect(buildScript).toMatch(/\bvite\s+build\b/);
    });
  });

  describe("Vite configuration build-time environment contract", () => {
    it("fails when VITE_MOBILE_API_BASE_URL is absent", () => {
      const originalEnv = process.env.VITE_MOBILE_API_BASE_URL;
      try {
        delete process.env.VITE_MOBILE_API_BASE_URL;
        expect(() => viteConfigFn({ mode: "production", command: "build" })).toThrow(
          /VITE_MOBILE_API_BASE_URL/i
        );
      } finally {
        if (originalEnv !== undefined) {
          process.env.VITE_MOBILE_API_BASE_URL = originalEnv;
        }
      }
    });

    it("fails when VITE_MOBILE_API_BASE_URL is malformed", () => {
      const originalEnv = process.env.VITE_MOBILE_API_BASE_URL;
      const malformedUrls = ["not-a-valid-url", "://missing-scheme", "htp://typo-scheme.com", "/relative/api"];
      try {
        for (const malformedUrl of malformedUrls) {
          process.env.VITE_MOBILE_API_BASE_URL = malformedUrl;
          expect(
            () => viteConfigFn({ mode: "production", command: "build" }),
            `Expected VITE_MOBILE_API_BASE_URL="${malformedUrl}" to throw`
          ).toThrow(/VITE_MOBILE_API_BASE_URL|HTTPS|url/i);
        }
      } finally {
        if (originalEnv !== undefined) {
          process.env.VITE_MOBILE_API_BASE_URL = originalEnv;
        } else {
          delete process.env.VITE_MOBILE_API_BASE_URL;
        }
      }
    });

    it("fails when VITE_MOBILE_API_BASE_URL uses non-HTTPS protocol", () => {
      const originalEnv = process.env.VITE_MOBILE_API_BASE_URL;
      const nonHttpsUrls = ["http://buckets-staging.zaosx.com", "http://localhost:3000", "ftp://api.zaosx.com"];
      try {
        for (const nonHttpsUrl of nonHttpsUrls) {
          process.env.VITE_MOBILE_API_BASE_URL = nonHttpsUrl;
          expect(
            () => viteConfigFn({ mode: "production", command: "build" }),
            `Expected non-HTTPS VITE_MOBILE_API_BASE_URL="${nonHttpsUrl}" to throw`
          ).toThrow(/VITE_MOBILE_API_BASE_URL|HTTPS/i);
        }
      } finally {
        if (originalEnv !== undefined) {
          process.env.VITE_MOBILE_API_BASE_URL = originalEnv;
        } else {
          delete process.env.VITE_MOBILE_API_BASE_URL;
        }
      }
    });

    it("accepts an absolute HTTPS URL and configures define replacement", () => {
      const originalEnv = process.env.VITE_MOBILE_API_BASE_URL;
      try {
        process.env.VITE_MOBILE_API_BASE_URL = "https://buckets-staging.zaosx.com/";
        const config = viteConfigFn({ mode: "production", command: "build" });
        expect(config.define?.["import.meta.env.VITE_MOBILE_API_BASE_URL"]).toBe(
          JSON.stringify("https://buckets-staging.zaosx.com")
        );
      } finally {
        if (originalEnv !== undefined) {
          process.env.VITE_MOBILE_API_BASE_URL = originalEnv;
        } else {
          delete process.env.VITE_MOBILE_API_BASE_URL;
        }
      }
    });
  });

  describe("Static bundle delivery contract", () => {
    it("keeps static output configuration separate from Next SSR", () => {
      const viteConfigPath = path.join(projectRoot, "src/mobile-shell/vite.config.ts");
      expect(fs.existsSync(viteConfigPath)).toBe(true);

      const viteConfig = fs.readFileSync(viteConfigPath, "utf-8");
      expect(viteConfig).toContain('base: "./"');
      expect(viteConfig).toContain('outDir: path.resolve(__dirname, "../../dist/mobile-shell")');
      expect(viteConfig).not.toMatch(/next\s+build|next\s+start/);
    });
  });
});
