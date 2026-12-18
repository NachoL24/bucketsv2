import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { readMobileAccessBearer } from "@/server/auth/mobile-access-session";
import { validateMobileAccessToken } from "@/server/auth/mobile-sessions";
import { getDashboardOverview } from "@/server/services/dashboard-overview";
import { handleMobileAuthOptions, withMobileAuthCors } from "../auth/cors";

export const dynamic = "force-dynamic";

export function OPTIONS(request: Request) {
  const response = handleMobileAuthOptions(request);
  if (response.headers.has("Access-Control-Allow-Origin")) {
    response.headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  }
  return response;
}

export async function GET(request: Request) {
  const token = readMobileAccessBearer(request.headers.get("authorization"));
  const session = token ? await validateMobileAccessToken(db, token) : null;
  const response = session
    ? NextResponse.json(await getDashboardOverview(db, session.user.id))
    : NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  response.headers.set("Cache-Control", "private, no-store");
  return withMobileAuthCors(request, response);
}
