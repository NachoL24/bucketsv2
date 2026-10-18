import pino, { type DestinationStream } from "pino";

const events = new Set(["reminder_response", "telegram_update", "mcp_message_failed", "mcp_send_failed", "auth_rate_limit", "auth_error", "auth_warning"]);
const actions = new Set(["login", "refresh", "google-link", "oauth-token", "oauth-revoke"]);
const outcomes = new Set(["limited", "unavailable", "received", "failed"]);
const scopes = new Set(["global", "source", "identity", "credential"]);

/** An allowlist prevents nested payloads, errors and free-form messages leaking. */
function safeLog(value: unknown): Record<string, string | number | boolean> {
  if (!value || typeof value !== "object" || value instanceof Error) return { event: "application_log" };
  const input = value as Record<string, unknown>;
  const result: Record<string, string | number | boolean> = { event: typeof input.event === "string" && events.has(input.event) ? input.event : "application_log" };
  for (const [field, allowed] of [["action", actions], ["outcome", outcomes], ["scope", scopes]] as const) {
    if (typeof input[field] === "string" && allowed.has(input[field])) result[field] = input[field];
  }
  if (result.event === "reminder_response") {
    if (typeof input.cold_start === "boolean") result.cold_start = input.cold_start;
    if (typeof input.response_latency_ms === "number" && Number.isFinite(input.response_latency_ms) && input.response_latency_ms >= 0) result.response_latency_ms = input.response_latency_ms;
  }
  return result;
}

type PrivacyLogger = Record<"info" | "warn" | "error" | "debug", (...values: unknown[]) => void> & {
  child(bindings: unknown): PrivacyLogger;
};

export function createPrivacyLogger(destination?: DestinationStream): PrivacyLogger {
  const options: pino.LoggerOptions = {
    level: process.env.LOG_LEVEL ?? "info",
    formatters: { bindings: () => ({}) },
  };
  const sink = destination ? pino(options, destination) : pino(options);
  // Expose no raw Pino binding API: child loggers cannot smuggle request data
  // around the payload sanitizer. Free-form strings and extra args are dropped.
  const logger: PrivacyLogger = {
    info: (...values) => sink.info(safeLog(values[0])),
    warn: (...values) => sink.warn(safeLog(values[0])),
    error: (...values) => sink.error(safeLog(values[0])),
    debug: (...values) => sink.debug(safeLog(values[0])),
    child: () => logger,
  };
  return logger;
}

export const logger = createPrivacyLogger();
