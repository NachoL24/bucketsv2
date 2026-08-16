#!/usr/bin/env node
import { PrismaClient } from "@prisma/client";
import { createApiKey } from "../src/server/auth/api-keys";

async function main() {
  const db = new PrismaClient();
  const args = process.argv.slice(2);
  const email = args[0];
  const name = args[1] ?? "Agent MCP Key";

  try {
    let user;
    if (email) {
      user = await db.user.findUnique({ where: { email } });
      if (!user) {
        console.error(`User with email '${email}' not found.`);
        process.exit(1);
      }
    } else {
      user = await db.user.findFirst({ orderBy: { createdAt: "asc" } });
      if (!user) {
        console.error("No users found in database.");
        process.exit(1);
      }
    }

    const { apiKey, rawKey } = await createApiKey(db, user.id, name);

    console.log("----------------------------------------------------------------");
    console.log("✨ Buckets API Key Created Successfully!");
    console.log(`User:     ${user.email} (${user.id})`);
    console.log(`Key Name: ${apiKey.name}`);
    console.log(`Prefix:   ${apiKey.keyPrefix}`);
    console.log("----------------------------------------------------------------");
    console.log(`API KEY:  ${rawKey}`);
    console.log("----------------------------------------------------------------");
    console.log("Use this key in your MCP client headers or CLI:");
    console.log(`Authorization: Bearer ${rawKey}`);
    console.log("----------------------------------------------------------------");
  } catch (err) {
    console.error("Error creating API key:", err);
    process.exit(1);
  } finally {
    await db.$disconnect();
  }
}

main();
