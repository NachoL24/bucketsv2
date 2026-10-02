import { NextResponse } from "next/server";
import { getSession } from "@/server/mcp/session-manager";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("sessionId");

  if (!sessionId) {
    return new NextResponse("Bad Request: Missing sessionId parameter", { status: 400 });
  }

  const session = getSession(sessionId);
  if (!session) {
    return new NextResponse("Session Not Found or Expired", { status: 404 });
  }

  try {
    const body = await request.json();

    // Dispatch message to transport handler
    if (session.transport.onmessage) {
      session.transport.onmessage(body);
    }

    return new NextResponse("Accepted", { status: 202 });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error("Error processing MCP message:", error);
    return new NextResponse(`Internal Error: ${msg}`, { status: 500 });
  }
}
