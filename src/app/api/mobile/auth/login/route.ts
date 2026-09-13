import { NextResponse } from "next/server";

import { db } from "@/server/db";
import { issueMobileSession } from "@/server/auth/mobile-sessions";
import { verifyPassword } from "@/server/auth/password";
import { handleMobileAuthOptions, withMobileAuthCors } from "../cors";
import { readMobileAuthJsonBody } from "../json-body";
import { loginRateLimiter } from "../rate-limit";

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
  const { email: rawEmail, password, deviceLabel: rawDeviceLabel } = parsedBody.body;
  if (typeof rawEmail !== "string" || typeof password !== "string" ||
    (rawDeviceLabel !== undefined && typeof rawDeviceLabel !== "string")) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const email = rawEmail.trim().toLowerCase();
  const deviceLabel = rawDeviceLabel?.trim() || undefined;
  if (!email || email.length > 254 || !password || password.length > 1024 ||
    (deviceLabel !== undefined && deviceLabel.length > 128)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // The origin is exposed, so request IP headers are client-controlled. The
  // normalized account identifier is the only safe login-rate-limit key.
  const rateLimit = loginRateLimiter.consume(email);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, {
      status: 429,
      headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
    });
  }

  const user = await db.user.findUnique({ where: { email } });
  if (!user || !(await verifyPassword(user.passwordHash, password))) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const session = await issueMobileSession(db, user.id, deviceLabel);
  return NextResponse.json({
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt.toISOString(),
    refreshExpiresAt: session.refreshExpiresAt.toISOString(),
    user: { id: user.id, email: user.email, name: user.displayName },
  });
}
