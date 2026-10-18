import { describe, expect, it } from "vitest";
import { createPrivacyLogger } from "./logger";

describe("privacy logging boundary", () => {
  it("retains diagnostic codes while removing nested payloads, exceptions and free text", () => {
    const lines: string[] = [];
    const logger = createPrivacyLogger({ write: (line) => { lines.push(line); } });
    const sensitive = "SYNTHETIC-PRIVATE-NOTIFICATION-TOKEN";
    logger.info({ event: "telegram_update", update: { message: { text: sensitive } }, rawText: sensitive });
    logger.error(new Error(sensitive), sensitive);
    logger.warn({ event: "auth_rate_limit", action: "login", outcome: "limited", scope: "identity", email: sensitive, headers: { authorization: sensitive } }, sensitive);
    logger.info(sensitive);
    logger.child({ rawText: sensitive, token: sensitive }).info({ event: sensitive, outcome: sensitive });
    expect(lines).toHaveLength(5);
    expect(lines.join("")).not.toContain(sensitive);
    expect(lines.map((line) => JSON.parse(line))).toEqual(expect.arrayContaining([
      expect.objectContaining({ event: "auth_rate_limit", action: "login", outcome: "limited", scope: "identity" }),
    ]));
  });
  it("keeps aggregate latency metrics without recording account or reminder identifiers", () => {
    let line = "";
    const logger = createPrivacyLogger({ write: (value) => { line = value; } });
    logger.info({ event: "reminder_response", user_id: "PRIVATE-USER", reminder_id: "PRIVATE-REMINDER", cold_start: true, response_latency_ms: 12 });
    expect(JSON.parse(line)).toMatchObject({ event: "reminder_response", cold_start: true, response_latency_ms: 12 });
    expect(line).not.toContain("PRIVATE");
  });
});
