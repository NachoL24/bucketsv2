import { NextResponse } from "next/server";

import { db } from "@/server/db";
import { validateApiKey } from "@/server/auth/api-keys";
import { handleToolCall, toolDefinitions } from "@/server/mcp/tools";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const url = new URL(request.url);
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim() ?? url.searchParams.get("token")?.trim();

  let authenticatedUser = null;
  if (token) {
    const auth = await validateApiKey(db, token);
    if (auth) authenticatedUser = auth.user.email;
  }

  return NextResponse.json({
    name: "buckets-mcp-server",
    version: "1.0.0",
    protocol: "mcp",
    transports: {
      sse: "/api/mcp/sse",
      messages: "/api/mcp/messages",
      directJsonRpc: "/api/mcp",
    },
    authenticatedUser,
    toolCount: toolDefinitions.length,
    tools: toolDefinitions.map((t) => ({ name: t.name, description: t.description })),
  });
}

export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32000, message: "Unauthorized: Missing API Key" }, id: null },
      { status: 401 },
    );
  }

  const auth = await validateApiKey(db, token);
  if (!auth) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32000, message: "Unauthorized: Invalid or expired API Key" }, id: null },
      { status: 401 },
    );
  }

  try {
    const body = await request.json();
    const { id, method, params } = body;

    if (method === "initialize") {
      return NextResponse.json({
        jsonrpc: "2.0",
        result: {
          protocolVersion: params?.protocolVersion ?? "2024-11-05",
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: "buckets-mcp-server",
            version: "1.0.0",
          },
        },
        id,
      });
    }

    if (method === "notifications/initialized" || method === "initialized") {
      return new Response(null, { status: 204 });
    }

    if (method === "tools/list") {
      return NextResponse.json({
        jsonrpc: "2.0",
        result: { tools: toolDefinitions },
        id,
      });
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const args = params?.arguments ?? {};
      try {
        const result = await handleToolCall(db, auth.user.id, toolName, args);
        return NextResponse.json({
          jsonrpc: "2.0",
          result: {
            content: [
              {
                type: "text",
                text: typeof result === "string" ? result : JSON.stringify(result, null, 2),
              },
            ],
          },
          id,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return NextResponse.json({
          jsonrpc: "2.0",
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: `Error executing ${toolName}: ${msg}`,
              },
            ],
          },
          id,
        });
      }
    }

    if (method === "ping") {
      return NextResponse.json({ jsonrpc: "2.0", result: {}, id });
    }

    return NextResponse.json({
      jsonrpc: "2.0",
      error: { code: -32601, message: `Method '${method}' not found` },
      id,
    });
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null },
      { status: 400 },
    );
  }
}
