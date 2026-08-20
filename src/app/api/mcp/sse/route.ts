import { NextResponse } from "next/server";

import { db } from "@/server/db";
import { validateApiKey } from "@/server/auth/api-keys";
import { createSession, removeSession } from "@/server/mcp/session-manager";
import { POST as handleDirectMcpPost } from "@/app/api/mcp/route";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const url = new URL(request.url);
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim() ?? url.searchParams.get("token")?.trim();

  if (!token) {
    return new NextResponse("Unauthorized: Missing API Key in Authorization header", { status: 401 });
  }

  const auth = await validateApiKey(db, token);
  if (!auth) {
    return new NextResponse("Unauthorized: Invalid or expired API Key", { status: 401 });
  }

  const sessionId = crypto.randomUUID();
  const encoder = new TextEncoder();

  let keepAliveInterval: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      await createSession(sessionId, auth.user.id, auth.user.email, controller, db);

      // Send initial endpoint event informing the client where to post messages
      const endpointUri = `/api/mcp/messages?sessionId=${sessionId}`;
      const payload = `event: endpoint\ndata: ${endpointUri}\n\n`;
      controller.enqueue(encoder.encode(payload));

      // Keep connection alive every 15 seconds to prevent proxy/idle timeouts
      keepAliveInterval = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          if (keepAliveInterval) clearInterval(keepAliveInterval);
        }
      }, 15000);
    },
    cancel() {
      if (keepAliveInterval) clearInterval(keepAliveInterval);
      removeSession(sessionId);
    },
  });

  request.signal.addEventListener("abort", () => {
    if (keepAliveInterval) clearInterval(keepAliveInterval);
    removeSession(sessionId);
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function POST(request: Request) {
  return handleDirectMcpPost(request);
}
