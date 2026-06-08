import pino from "pino";

// Logger estructurado. En prod salida JSON (ingerible por cualquier colector).
export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
});
