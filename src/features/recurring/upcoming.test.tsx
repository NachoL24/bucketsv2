/** @vitest-environment jsdom */
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { FeatureClient } from "@/features/shared/client";
import { UpcomingReminders } from "./upcoming";
it("shows existing expected obligations without claiming they are reserved", async () => {
  const read = vi.fn().mockResolvedValue([{ id: "reminder", description: "Alquiler", amountExpected: "150000", currency: "ARS", scheduledFor: "2026-10-24T12:00:00Z" }]);
  render(<UpcomingReminders client={{ recurrentRuleListReminders: read } as unknown as FeatureClient} />);
  expect(await screen.findByText("Alquiler")).toBeInTheDocument();
  expect(read).toHaveBeenCalledWith({ status: "pending" });
  expect(screen.queryByText(/reservado/i)).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Ver todos" })).toHaveAttribute("href", "/recurrentes");
});
it("offers retry after a read failure without hiding the rest of the dashboard", async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([]);
  render(<UpcomingReminders client={{ recurrentRuleListReminders: read } as unknown as FeatureClient} />);
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("No hay recordatorios pendientes.")).toBeInTheDocument();
});
