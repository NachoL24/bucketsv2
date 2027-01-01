/** @vitest-environment jsdom */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BucketAssignment } from "./bucket-assignment";

describe("Para asignar en Sobres", () => {
  it("shows only the canonical peso amount", () => {
    render(<BucketAssignment assignment={{
      status: "estimated", closeMonth: "2026-11", toAssignArs: "4000374.07", totalSpendableArs: "4200000",
      missingCoverageArs: "0", shortfallBeforeSpendingArs: "0", budgetBuckets: [],
      deductions: {
        protectedArs: "0", postedCardDebtArs: "0", confirmedCardCoverageArs: "0",
        plannedInstallmentsArs: "0", extraCardReserveArs: "0", contactPayablesArs: "0",
      } as Extract<NonNullable<React.ComponentProps<typeof BucketAssignment>["assignment"]>, {status: "estimated"}>["deductions"],
    }} />);
    const strip = within(screen.getByRole("region", { name: "Para asignar" }));
    expect(strip.getByText("≈ $ 4.000.374,07")).toBeInTheDocument();
    expect(strip.getByRole("group", { name: "Moneda de visualización de sobres" })).toBeInTheDocument();
    expect(strip.queryByText(/US\$/)).toBeNull();
    expect(strip.getByRole("link")).toHaveAttribute("href", "/");
  });

  it("does not show a numeric zero or a legacy value when conversion is unavailable", () => {
    render(<BucketAssignment assignment={{ status: "missing_reference", closeMonth: "2026-11" }} />);
    expect(screen.getByText("No disponible en pesos")).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).toBeNull();
  });
});
