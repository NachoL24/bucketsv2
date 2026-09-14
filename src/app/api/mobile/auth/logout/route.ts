import { NextResponse } from "next/server";

import { readMobileAccessBearer } from "@/server/auth/mobile-access-session";
import { revokeMobileSessionByAccessToken } from "@/server/auth/mobile-sessions";
import { db } from "@/server/db";

import { handleMobileAuthOptions, withMobileAuthCors } from "../cors";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: Request) {
  return handleMobileAuthOptions(request);
}

export async function POST(request: Request) {
  return withMobileAuthCors(request, await handlePost(request));
}

async function handlePost(request: Request) {
  const accessToken = readMobileAccessBearer(request.headers.get("authorization"));
  if (!accessToken || !(await revokeMobileSessionByAccessToken(db, accessToken))) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  return new NextResponse(null, { status: 204 });
}
