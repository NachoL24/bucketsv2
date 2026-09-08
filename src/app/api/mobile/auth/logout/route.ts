import { NextResponse } from "next/server";

import { readMobileAccessBearer } from "@/server/auth/mobile-access-session";
import { revokeMobileSessionByAccessToken } from "@/server/auth/mobile-sessions";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const accessToken = readMobileAccessBearer(request.headers.get("authorization"));
  if (!accessToken || !(await revokeMobileSessionByAccessToken(db, accessToken))) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  return new NextResponse(null, { status: 204 });
}
