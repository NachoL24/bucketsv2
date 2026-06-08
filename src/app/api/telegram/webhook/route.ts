import { NextResponse } from "next/server";

import { logger } from "@/lib/logger";

// Placeholder de Hito 0: valida el secret header y loggea el update.
// El bot real (Telegraf, comandos, reminders) se implementa en Hito 3.
export async function POST(req: Request) {
  const secret = req.headers.get("x-telegram-bot-api-secret-token");
  if (!secret || secret !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return new NextResponse("forbidden", { status: 403 });
  }

  const update = await req.json().catch(() => null);
  logger.info({ event: "telegram_update", update });

  return NextResponse.json({ ok: true });
}
