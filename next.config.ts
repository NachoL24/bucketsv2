import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagen Docker chica: Next emite un server.js autocontenido en .next/standalone.
  output: "standalone",
  // No compartir los artefactos del servidor habitual con el de Playwright.
  ...(process.env.BUCKETS_E2E_SERVER === "true" ? { distDir: ".next-e2e" } : {}),
  // Módulos nativos / que no deben bundlearse en el server.
  serverExternalPackages: ["argon2", "@prisma/client"],
  async headers() {
    return [
      {
        source: "/oauth/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          // Native POST forms need Origin; no-referrer would turn it into null.
          // strict-origin keeps the origin while withholding paths and queries.
          { key: "Referrer-Policy", value: "strict-origin" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
      {
        // HTML dinámico: nunca conservar una versión vieja en Cloudflare/WebView.
        source: "/((?!_next/static|_next/image).*)",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
