import { describe, it, expect, vi } from "vitest";

import { logger } from "./logger";
import { logReminderResponse } from "./metrics";

describe("logReminderResponse", () => {
  it("emite el evento reminder_response con los campos esperados", () => {
    const spy = vi.spyOn(logger, "info").mockImplementation(() => undefined);

    const firedAt = new Date(Date.now() - 5000);
    logReminderResponse({
      reminderId: "r1",
      userId: "u1",
      firedAt,
      coldStart: true,
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const payload = spy.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      event: "reminder_response",
      reminder_id: "r1",
      user_id: "u1",
      cold_start: true,
    });
    expect(payload.response_latency_ms as number).toBeGreaterThanOrEqual(4900);

    spy.mockRestore();
  });
});
