import { authorizationServerMetadata, oauthErrorResponse, oauthJson, requireOAuthConfig } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  try {
    const response = oauthJson(authorizationServerMetadata(requireOAuthConfig()));
    response.headers.set("Access-Control-Allow-Origin", "*");
    return response;
  } catch (error) {
    return oauthErrorResponse(error);
  }
}
