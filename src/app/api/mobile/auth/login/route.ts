import { NextResponse } from "next/server";

import { db } from "@/server/db";
import { createApiKey } from "@/server/auth/api-keys";
import { verifyPassword } from "@/server/auth/password";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  if (typeof body.email !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const user = await db.user.findUnique({ where: { email: body.email } });
  if (!user || !(await verifyPassword(user.passwordHash, body.password))) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  const { rawKey } = await createApiKey(db, user.id, "Buckets Mobile", expiresAt);
  return NextResponse.json({ token: rawKey, user: { id: user.id, email: user.email, name: user.displayName } });
}
