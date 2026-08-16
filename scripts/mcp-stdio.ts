#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PrismaClient } from "@prisma/client";

// Ensure environment variables from .env.local / .env are loaded even when started from external directories
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

for (const envFileName of [".env.local", ".env"]) {
  const envFilePath = path.join(projectRoot, envFileName);
  if (fs.existsSync(envFilePath)) {
    try {
      if (typeof process.loadEnvFile === "function") {
        process.loadEnvFile(envFilePath);
      } else {
        const raw = fs.readFileSync(envFilePath, "utf-8");
        for (const line of raw.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const eqIdx = trimmed.indexOf("=");
          if (eqIdx !== -1) {
            const key = trimmed.slice(0, eqIdx).trim();
            const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
            if (!process.env[key]) {
              process.env[key] = val;
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }
}

import { validateApiKey } from "../src/server/auth/api-keys";
import { createMcpServer } from "../src/server/mcp/server";

async function main() {
  // Parse API key from arguments or environment
  const args = process.argv.slice(2);
  let rawKey = process.env.BUCKETS_API_KEY;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--key" && args[i + 1]) {
      rawKey = args[i + 1];
      break;
    }
  }

  const db = new PrismaClient();

  try {
    let userId: string;

    if (rawKey) {
      const auth = await validateApiKey(db, rawKey);
      if (!auth) {
        console.error("Invalid or expired API Key provided.");
        process.exit(1);
      }
      userId = auth.user.id;
      console.error(`Buckets MCP Server authenticated as: ${auth.user.email}`);
    } else {
      // If no key passed in local CLI mode, fallback to the first user found in local DB
      const firstUser = await db.user.findFirst({ orderBy: { createdAt: "asc" } });
      if (!firstUser) {
        console.error("No users found in database and no --key provided.");
        process.exit(1);
      }
      userId = firstUser.id;
      console.error(`Buckets MCP Server running for local user: ${firstUser.email}`);
    }

    const server = createMcpServer(db, userId);
    const transport = new StdioServerTransport();

    await server.connect(transport);
    console.error("Buckets MCP Server running on STDIO transport.");
  } catch (error) {
    console.error("Failed to start Buckets MCP Server:", error);
    process.exit(1);
  }
}

main();
