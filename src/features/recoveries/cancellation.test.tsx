// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RecoveryCancellation } from "./cancellation";
const recovery = { id: "r-1", amount: "4200", currency: "ARS" };
beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function fillReason() {
  fireEvent.click(screen.getByText("Cancelar sin cobro"));
  fireEvent.change(screen.getByLabelText("Motivo del acuerdo sin cobro"), { target: { value: "Acuerdo sin dinero" } });
}
it("requires a reason and sends only the nonmonetary contract, without an account", async () => {
  const cancel = vi.fn().mockResolvedValue({}); const onSuccess = vi.fn();
  render(<RecoveryCancellation recovery={recovery} cancel={cancel} onSuccess={onSuccess} />);
  expect(screen.getByRole("button", { hidden: true })).toBeDisabled();
  fillReason();
  expect(screen.getByText(/todavía no se puede deshacer/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar cancelación sin cobro" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
  expect(cancel).toHaveBeenCalledWith({ recoveryId: "r-1", amount: "4200", reason: "Acuerdo sin dinero", clientMutationId: expect.any(String) });
  expect(screen.getByRole("button")).toBeDisabled();
});
it("keeps the same request UUID through an uncertain network result and remount", async () => {
  const cancel = vi.fn().mockRejectedValueOnce(new Error("Respuesta perdida")).mockResolvedValue({});
  const view = render(<RecoveryCancellation recovery={recovery} cancel={cancel} onSuccess={vi.fn()} />);
  fillReason(); fireEvent.click(screen.getByRole("button"));
  await screen.findByText("Respuesta perdida");
  const id = cancel.mock.calls[0][0].clientMutationId;
  view.unmount();
  render(<RecoveryCancellation recovery={recovery} cancel={cancel} onSuccess={vi.fn()} />);
  fillReason(); fireEvent.click(screen.getByRole("button"));
  await waitFor(() => expect(cancel).toHaveBeenCalledTimes(2));
  expect(cancel.mock.calls[1][0].clientMutationId).toBe(id);
});
it("never submits twice while pending or after success when refreshing fails", async () => {
  let resolve!: (value: unknown) => void;
  const cancel = vi.fn().mockReturnValue(new Promise((r) => { resolve = r; }));
  render(<RecoveryCancellation recovery={recovery} cancel={cancel} onSuccess={async () => { throw new Error("No se pudo actualizar la vista"); }} />);
  fillReason(); const button = screen.getByRole("button");
  fireEvent.click(button); fireEvent.click(button);
  expect(cancel).toHaveBeenCalledOnce();
  resolve({});
  await screen.findByText("Cancelación sin cobro confirmada.");
  expect(button).toBeDisabled();
  fireEvent.click(button); expect(cancel).toHaveBeenCalledOnce();
});
