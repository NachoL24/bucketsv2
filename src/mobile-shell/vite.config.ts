import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode ?? "production", process.cwd(), "");
  const apiBaseUrl = process.env.VITE_MOBILE_API_BASE_URL || env.VITE_MOBILE_API_BASE_URL;

  if (!apiBaseUrl || !apiBaseUrl.trim()) {
    throw new Error(
      "Missing required environment variable VITE_MOBILE_API_BASE_URL for mobile shell build."
    );
  }

  let parsedApiBaseUrl: URL;
  try {
    parsedApiBaseUrl = new URL(apiBaseUrl.trim());
  } catch {
    throw new Error("VITE_MOBILE_API_BASE_URL must be an absolute HTTPS URL.");
  }
  if (
    parsedApiBaseUrl.protocol !== "https:" ||
    !parsedApiBaseUrl.hostname ||
    parsedApiBaseUrl.username ||
    parsedApiBaseUrl.password
  ) {
    throw new Error("VITE_MOBILE_API_BASE_URL must be an absolute HTTPS URL without credentials.");
  }
  const normalizedApiBaseUrl = parsedApiBaseUrl.toString().replace(/\/+$/, "");

  return {
    root: path.resolve(__dirname),
    base: "./",
    plugins: [react()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, ".."),
      },
    },
    define: {
      "import.meta.env.VITE_MOBILE_API_BASE_URL": JSON.stringify(normalizedApiBaseUrl),
    },
    build: {
      outDir: path.resolve(__dirname, "../../dist/mobile-shell"),
      emptyOutDir: true,
    },
  };
});
