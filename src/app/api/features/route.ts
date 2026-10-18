import { readMobileAccessBearer } from "@/server/auth/mobile-access-session";
import { NextResponse } from "next/server";
import { TRPCError } from "@trpc/server";
import { ZodError } from "zod";
import { auth } from "@/server/auth";
import { createTRPCRequestContext } from "@/server/trpc/request-context";
import { featureHandlers } from "@/server/features/registry";
import { readMobileAuthJsonBody } from "../mobile/auth/json-body";
import {
  handleMobileAuthOptions,
  withMobileAuthCors,
} from "../mobile/auth/cors";
export const dynamic = "force-dynamic";
export const OPTIONS = handleMobileAuthOptions;
export async function POST(request: Request) {
  const reply = (body: unknown, status = 200) =>
    withMobileAuthCors(
      request,
      NextResponse.json(body, {
        status,
        headers: { "Cache-Control": "private, no-store" },
      }),
    );
  try {
    const context = await createTRPCRequestContext(request, () => auth());
    if (!context.session?.user.id)
      return reply({ error: "Sesión inválida." }, 401);
    // Cookie writes require same origin. Native clients authenticate with Bearer;
    // their localhost Origin is handled by the narrow mobile CORS allowlist.
    if (readMobileAccessBearer(request.headers.get("authorization")) === null) {
      // Next standalone can use its container bind address for request.url.
      // Use the configured public origin; forwarded host headers are not authority.
      const publicUrl = process.env.AUTH_URL || process.env.NEXTAUTH_URL || request.url;
      if (request.headers.get("origin") !== new URL(publicUrl).origin)
        return reply({ error: "Origen inválido." }, 403);
    }
    const parsed = await readMobileAuthJsonBody(request);
    if (!parsed.ok)
      return reply({ error: "Solicitud inválida." }, parsed.status);
    const handlers = featureHandlers(context.db, context.session.user.id);
    const operation = parsed.body.operation;
    if (typeof operation !== "string" || !Object.hasOwn(handlers, operation))
      return reply({ error: "Operación desconocida." }, 400);
    const handler = handlers[operation as keyof typeof handlers];
    return reply({ data: await handler(parsed.body.input ?? {}) });
  } catch (error) {
    if (error instanceof ZodError)
      return reply(
        { error: error.issues[0]?.message ?? "Datos inválidos." },
        400,
      );
    if (error instanceof TRPCError)
      return reply(
        { error: error.message },
        error.code === "NOT_FOUND"
          ? 404
          : error.code === "CONFLICT"
            ? 409
            : 400,
      );
    return reply(
      { error: "No se pudo completar la operación. Reintentá." },
      500,
    );
  }
}
