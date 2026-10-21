/** @vitest-environment jsdom */
import React from "react";
import {render, screen} from "@testing-library/react";
import {expect, it} from "vitest";
import {MonthlyCashFlowChart} from "./chart";

it("shows a compact currency-specific empty state without reserving chart height", () => {
  const {container}=render(<MonthlyCashFlowChart currency="USD" points={[]} href={()=>"/historial"} />);
  expect(screen.getByText("No hay movimientos en USD en este período.")).toBeVisible();
  expect(container.querySelector("svg")).toBeNull();
});

it("keeps income and expense drill-down links when that currency has activity", () => {
  render(<MonthlyCashFlowChart currency="ARS" points={[{month:"2026-10",income:"1000",expenses:"250"}]} href={(month,flow)=>`/historial?month=${month}&financialFlow=${flow}`} />);
  expect(screen.getByRole("link",{name:/2026-10: ingresos/})).toHaveAttribute("href","/historial?month=2026-10&financialFlow=income");
  expect(screen.getByRole("link",{name:/2026-10: gastos/})).toHaveAttribute("href","/historial?month=2026-10&financialFlow=expense");
  expect(screen.queryByText(/No hay movimientos/)).not.toBeInTheDocument();
});
