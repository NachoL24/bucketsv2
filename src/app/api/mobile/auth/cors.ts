import { NextResponse } from "next/server";

export const MOBILE_AUTH_ALLOWED_ORIGIN = "https://localhost";

export function isAllowedMobileAuthOrigin(origin: string | null): boolean {
  return origin === MOBILE_AUTH_ALLOWED_ORIGIN;
}

function appendVaryOrigin(headers: Headers) {
  const existingVary = headers.get("Vary");
  if (!existingVary) {
    headers.set("Vary", "Origin");
  } else {
    const parts = existingVary.split(",").map((part) => part.trim());
    if (!parts.some((part) => part.toLowerCase() === "origin")) {
      headers.set("Vary", `${existingVary}, Origin`);
    }
  }
}

export function handleMobileAuthOptions(request: Request): NextResponse {
  if (isAllowedMobileAuthOrigin(request.headers.get("origin"))) {
    return new NextResponse(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": MOBILE_AUTH_ALLOWED_ORIGIN,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        Vary: "Origin",
      },
    });
  }

  return new NextResponse(null, { status: 204 });
}

export function withMobileAuthCors<T extends Response>(request: Request, response: T): T {
  if (isAllowedMobileAuthOrigin(request.headers.get("origin"))) {
    response.headers.set("Access-Control-Allow-Origin", MOBILE_AUTH_ALLOWED_ORIGIN);
    appendVaryOrigin(response.headers);
  }
  return response;
}
