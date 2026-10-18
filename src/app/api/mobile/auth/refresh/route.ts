import { NextResponse } from "next/server";

import { rotateMobileRefreshToken } from "@/server/auth/mobile-sessions";
import { db } from "@/server/db";
import { handleMobileAuthOptions, withMobileAuthCors } from "../cors";
import { readMobileAuthJsonBody } from "../json-body";
import { isWellFormedRefreshToken, refreshRateLimitKey } from "../rate-limit";
import { checkAuthRateLimit } from "@/server/security/auth-rate-limit";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: Request) {
  return handleMobileAuthOptions(request);
}

export async function POST(request: Request) {
  return withMobileAuthCors(request, await handlePost(request));
}

async function handlePost(request: Request) {
  const parsedBody = await readMobileAuthJsonBody(request);
  if (!parsedBody.ok) {
    return NextResponse.json(
      { error: parsedBody.status === 413 ? "Request body too large" : "Invalid request" },
      { status: parsedBody.status },
    );
  }
  const { refreshToken } = parsedBody.body;
  const rateLimit = await checkAuthRateLimit("refresh", request.headers, refreshRateLimitKey(refreshToken));
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: rateLimit.reason === "limited" ? "Too many requests" : "Temporarily unavailable" }, {
      status: rateLimit.reason === "limited" ? 429 : 503,
      headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
    });
  }

  if (!isWellFormedRefreshToken(refreshToken)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const session = await rotateMobileRefreshToken(db, refreshToken);
  if (!session) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  return NextResponse.json({
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt.toISOString(),
    refreshExpiresAt: session.refreshExpiresAt.toISOString(),
  });
}
