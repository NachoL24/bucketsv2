import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagen Docker chica: Next emite un server.js autocontenido en .next/standalone.
  output: "standalone",
  // Módulos nativos / que no deben bundlearse en el server.
  serverExternalPackages: ["argon2", "@prisma/client"],
};

export default nextConfig;
