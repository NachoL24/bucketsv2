#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PrismaClient } from "@prisma/client";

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
