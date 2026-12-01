// @vitest-environment jsdom
import React from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FxRepairDialog, type FxRepairClient } from "./fx-repair";
import { planFxAllocation } from "@/lib/fx-allocation";
const id = "00000000-0000-4000-8000-000000000001";
const exchangeId = "00000000-0000-4000-8000-000000000002";
const buckets = [{ id, name: "Demo reserve", currency: "ARS" as const, firm: "0", reserves: { USD: "900" }, isPaymentBucket: false }];
const exchange = { id: exchangeId, currencyFrom: "USD" as const, currencyTo: "ARS" as const, amountFrom: "500", amountTo: "800000", usedFrom: "0", usedTo: "0" };
let client: FxRepairClient;
beforeEach(() => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  client = {
    exchangeAllocationPreview: vi.fn(async (input: unknown) => ({
      exchange, buckets, toAssign: [{ currency: "USD", amount: "-400" }, { currency: "ARS", amount: "800000" }],
      receipts: [], after: [], proposedAssignedFrom: "400",
      currentMonth: "2026-12", exchangeMonth: "2026-11",
      budgetMonth: (input as { budgetMonth?: string }).budgetMonth ?? "2026-12",
      previewToken: (input as { selections: [] }).selections.length ? "a".repeat(64) : null,
      monthImpact: (input as { selections: [] }).selections.length ? [
        { month: "2026-11", buckets: [{ id, name: "Demo reserve", slices: [{ currency: "ARS", before: "-650000", after: "-10000" }] }] },
      ] : [],
      plan: planFxAllocation({ ...exchange, buckets, selections: (input as { selections: [] }).selections }),
    })),
    exchangeAllocationApply: vi.fn().mockResolvedValue({ id, reversed: false }),
    exchangeAllocationReverse: vi.fn().mockResolvedValue({ id, reversed: true }),
  };
});
async function chooseReserve() {
  await screen.findByRole("button", { name: /elegir otro slice/i });
  expect(screen.queryByLabelText("Slice de origen 1")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /elegir otro slice/i }));
  fireEvent.change(screen.getByLabelText("Slice de origen 1"), { target: { value: id } });
  fireEvent.change(screen.getByLabelText("Importe a convertir 1"), { target: { value: "400" } });
  await waitFor(() => expect(screen.getByRole("button", { name: /confirmar solo asignaciones/i })).toBeEnabled());
}
it("previews selected reserves and applies only a budget command, retaining its UUID on uncertain retry", async () => {
  vi.mocked(client.exchangeAllocationApply).mockRejectedValueOnce(new Error("Network unavailable"));
  render(<FxRepairDialog exchangeId={exchangeId} client={client} onClose={() => {}} />);
  await chooseReserve();
  expect(screen.getByText(/las cuentas no cambian/i)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /confirmar solo asignaciones/i }));
  await screen.findByText("Network unavailable");
  fireEvent.click(screen.getByRole("button", { name: /confirmar solo asignaciones/i }));
  await waitFor(() => expect(client.exchangeAllocationApply).toHaveBeenCalledTimes(2));
  const calls = vi.mocked(client.exchangeAllocationApply).mock.calls;
  expect(calls[0][0]).toEqual(calls[1][0]);
  expect(calls[0][0]).toMatchObject({ exchangeId, selections: [{ bucketFromId: id, bucketToId: id, amountFrom: "400" }] });
});
it("blocks historical repair offline without queueing or sending a cash operation", async () => {
  render(<FxRepairDialog exchangeId={exchangeId} client={client} onClose={() => {}} />);
  await chooseReserve();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  fireEvent.click(screen.getByRole("button", { name: /confirmar solo asignaciones/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/conectate/i);
  expect(client.exchangeAllocationApply).not.toHaveBeenCalled();
});
it("prevents duplicate clicks while a confirmation is pending", async () => {
  let resolve!: (value: { id: string; reversed: boolean }) => void;
  vi.mocked(client.exchangeAllocationApply).mockReturnValue(new Promise(done => { resolve = done; }));
  render(<FxRepairDialog exchangeId={exchangeId} client={client} onClose={() => {}} />);
  await chooseReserve();
  const button = screen.getByRole("button", { name: /confirmar solo asignaciones/i });
  fireEvent.click(button); fireEvent.click(button);
  expect(client.exchangeAllocationApply).toHaveBeenCalledTimes(1);
  resolve({ id, reversed: false });
  await waitFor(() => expect(screen.getByRole("button", { name: /confirmar solo asignaciones/i })).toBeDisabled());
});
it("shows a retryable preview error and never confirms unreviewed selections", async () => {
  vi.mocked(client.exchangeAllocationPreview).mockRejectedValueOnce(new Error("Preview unavailable"));
  render(<FxRepairDialog exchangeId={exchangeId} client={client} onClose={() => {}} />);
  await screen.findByText("Preview unavailable");
  expect(screen.queryByRole("button", { name: /confirmar solo asignaciones/i })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /reintentar carga/i }));
  await screen.findByRole("button", { name: /elegir otro slice/i });
  expect(client.exchangeAllocationApply).not.toHaveBeenCalled();
});

it("reviews the newly selected month before allowing a historical confirmation", async () => {
  render(<FxRepairDialog exchangeId={exchangeId} client={client} onClose={() => {}} />);
  await chooseReserve();
  fireEvent.change(screen.getByLabelText("Mes de la asignación"), { target: { value: "2026-11" } });
  const confirm = screen.getByRole("button", { name: /confirmar solo asignaciones/i });
  expect(confirm).toBeDisabled();
  await screen.findByRole("region", { name: "Impacto por mes" });
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() => expect(client.exchangeAllocationApply).toHaveBeenCalledWith(expect.objectContaining({ budgetMonth: "2026-11", previewToken: "a".repeat(64) })));
});
