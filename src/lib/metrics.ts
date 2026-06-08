import { logger } from "./logger";

// Métrica de negocio crítica (spec §7.2 — CEO signoff #2):
// time_to_user_response_after_bot_message, segmentada cold/warm.
// En Hito 0 dejamos el helper listo; se conecta al flujo real del bot en Hito 3.
export function logReminderResponse(params: {
  reminderId: string;
  userId: string;
  firedAt: Date;
  coldStart: boolean;
}): void {
  const latencyMs = Date.now() - params.firedAt.getTime();
  logger.info({
    event: "reminder_response",
    reminder_id: params.reminderId,
    user_id: params.userId,
    response_latency_ms: latencyMs,
    cold_start: params.coldStart,
  });
}
