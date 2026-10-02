import { describe, expect, it } from "vitest";

import { computeNextRun } from "./dates";

const ART = "America/Argentina/Buenos_Aires";

describe("computeNextRun", () => {
  it("caps monthly day 31 to the last day of a short month", () => {
    expect(computeNextRun(
      { frequency: "monthly", dayOfMonth: 31 }, new Date("2026-02-10T12:00:00.000Z"), ART,
    ).toISOString()).toBe("2026-02-28T12:00:00.000Z");
  });

  it("keeps a monthly run today before 09:00", () => {
    expect(computeNextRun(
      { frequency: "monthly", dayOfMonth: 15 }, new Date("2026-05-15T10:00:00.000Z"), ART,
    ).toISOString()).toBe("2026-05-15T12:00:00.000Z");
  });

  it("advances a monthly run at 09:00", () => {
    expect(computeNextRun(
      { frequency: "monthly", dayOfMonth: 15 }, new Date("2026-05-15T12:00:00.000Z"), ART,
    ).toISOString()).toBe("2026-06-15T12:00:00.000Z");
  });

  it("keeps a weekly run today before 09:00", () => {
    expect(computeNextRun(
      { frequency: "weekly", dayOfWeek: 1 }, new Date("2026-05-11T10:00:00.000Z"), ART,
    ).toISOString()).toBe("2026-05-11T12:00:00.000Z");
  });

  it("advances a weekly run at 09:00", () => {
    expect(computeNextRun(
      { frequency: "weekly", dayOfWeek: 1 }, new Date("2026-05-11T12:00:00.000Z"), ART,
    ).toISOString()).toBe("2026-05-18T12:00:00.000Z");
  });

  it("rejects invalid schedules", () => {
    expect(() => computeNextRun(
      { frequency: "weekly", dayOfWeek: 7 }, new Date(), ART,
    )).toThrow("Día inválido");
  });
});
