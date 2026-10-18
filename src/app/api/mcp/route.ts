import { NextResponse } from "next/server";

import { db } from "@/server/db";
import { validateApiKey } from "@/server/auth/api-keys";
import { authenticateMcp, mcpChallenge, validMcpOrigin } from "@/server/mcp/authentication";
import { InsufficientMcpScopeError, requiredToolScope, READ_ONLY_TOOLS } from "@/server/mcp/scopes";
import { handleToolCall, toolDefinitions } from "@/server/mcp/tools";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  // Streamable HTTP clients probe GET for an optional standalone SSE stream.
  // This endpoint is stateless JSON; legacy SSE remains at /api/mcp/sse.
  if (request.headers.get("accept")?.includes("text/event-stream")) {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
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
  if (!validMcpOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token || (!token.startsWith("bkt_live_") && !/^Bearer\s+\S+$/i.test(authHeader ?? ""))) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32000, message: "Unauthorized: Missing API Key" }, id: null },
      { status: 401, headers: { "WWW-Authenticate": mcpChallenge(), "Cache-Control": "no-store" } },
    );
  }

  const auth = await authenticateMcp(db, token);
  if (!auth || (auth.oauth && new URL(request.url).pathname !== "/api/mcp")) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32000, message: "Unauthorized: Invalid or expired API Key" }, id: null },
      { status: 401, headers: { "WWW-Authenticate": mcpChallenge(), "Cache-Control": "no-store" } },
    );
  }

  try {
    const body = await request.json();
    const { id, method, params } = body;

    if (method === "initialize") {
      return NextResponse.json({
        jsonrpc: "2.0",
        result: {
          protocolVersion: auth.oauth
            ? (["2024-11-05", "2025-03-26", "2025-06-18"].includes(params?.protocolVersion) ? params.protocolVersion : "2025-06-18")
            : params?.protocolVersion ?? "2024-11-05",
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
      return new Response(null, { status: auth.oauth ? 202 : 204 });
    }

    if (method === "tools/list") {
      return NextResponse.json({
        jsonrpc: "2.0",
        result: { tools: auth.oauth ? toolDefinitions.map((tool) => ({
          ...tool,
          annotations: { readOnlyHint: READ_ONLY_TOOLS.has(tool.name), destructiveHint: !READ_ONLY_TOOLS.has(tool.name), openWorldHint: false },
          securitySchemes: [{ type: "oauth2", scopes: [requiredToolScope(tool.name)] }],
        })) : toolDefinitions },
        id,
      });
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const args = params?.arguments ?? {};
      try {
        const result = await handleToolCall(db, auth.userId, toolName, args, auth.scopes);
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
        if (err instanceof InsufficientMcpScopeError) {
          const challenge = mcpChallenge(err.scope);
          return NextResponse.json({
            jsonrpc: "2.0", id, result: { isError: true,
              content: [{ type: "text", text: "This action requires additional permission. Reconnect with write access only if you want to allow changes." }],
              _meta: { "mcp/www_authenticate": [challenge] },
            },
          }, { status: 403, headers: { "WWW-Authenticate": challenge, "Cache-Control": "no-store" } });
        }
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
