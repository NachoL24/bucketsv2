// @vitest-environment jsdom
import React from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaymentCorrectionDialog, type PaymentCorrectionClient } from "./payment-correction";
const movementId = "00000000-0000-4000-8000-000000000001";
const cardId = "00000000-0000-4000-8000-000000000002";
let client: PaymentCorrectionClient;
beforeEach(() => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  client = {
    paymentCorrectionOptions: vi.fn().mockResolvedValue({ cards: [{ id: cardId, name: "Visa", currency: "ARS" }] }),
    paymentCorrectionPreview: vi.fn().mockResolvedValue({ snapshot: "a".repeat(64), movementId, description: "Barista", currency: "ARS",
      bank: { id: "bank", name: "Galicia", before: "1089016.25", after: "1114016.25" },
      card: { id: cardId, name: "Visa", before: "1009691.49", after: "1034691.49" }, total: "25000", ownAmount: "17750",
      cashAlreadyReceived: "7250", ownCoverage: "17750", receiptCoverage: "7250", coverageAfter: "1034691.49", remainingGap: "0", ownSlices: { firm: "17750", reserves: {} } }),
    paymentCorrectionApply: vi.fn().mockResolvedValue({ id: "audit", movementId }),
  };
});
async function review() {
  await screen.findByRole("option", { name: /Visa/ });
  fireEvent.change(screen.getByLabelText("Tarjeta correcta"), { target: { value: cardId } });
  fireEvent.click(screen.getByRole("button", { name: "Revisar corrección" }));
  await screen.findByRole("region", { name: "Vista previa de corrección" });
}
it("requires preview and reason and retains its mutation ID after an uncertain response", async () => {
  vi.mocked(client.paymentCorrectionApply).mockRejectedValueOnce(new Error("Respuesta perdida"));
  const saved = vi.fn();
  render(<PaymentCorrectionDialog movementId={movementId} client={client} onClose={() => {}} onSaved={saved} />);
  const confirm = screen.getByRole("button", { name: "Confirmar corrección de pago" });
  expect(confirm).toBeDisabled(); await review(); expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Motivo de la corrección"), { target: { value: "Fue Visa" } });
  fireEvent.click(confirm); await screen.findByText("Respuesta perdida");
  fireEvent.click(confirm); await screen.findByRole("status");
  expect(vi.mocked(client.paymentCorrectionApply).mock.calls[0]).toEqual(vi.mocked(client.paymentCorrectionApply).mock.calls[1]);
  expect(saved).toHaveBeenCalledTimes(1);
});
it("blocks duplicate confirmation and closing while saving", async () => {
  let resolve!: (value: { id: string; movementId: string }) => void;
  vi.mocked(client.paymentCorrectionApply).mockReturnValue(new Promise(done => { resolve = done; }));
  const close = vi.fn();
  render(<PaymentCorrectionDialog movementId={movementId} client={client} onClose={close} onSaved={() => {}} />);
  await review(); fireEvent.change(screen.getByLabelText("Motivo de la corrección"), { target: { value: "Fue Visa" } });
  const confirm = screen.getByRole("button", { name: "Confirmar corrección de pago" });
  fireEvent.click(confirm); fireEvent.click(confirm);
  expect(client.paymentCorrectionApply).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
  expect(close).not.toHaveBeenCalled();
  resolve({ id: "audit", movementId }); await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
});
it("cancels without writing and invalidates a preview when the card selection changes", async () => {
  const close = vi.fn();
  render(<PaymentCorrectionDialog movementId={movementId} client={client} onClose={close} onSaved={() => {}} />);
  await review();
  fireEvent.change(screen.getByLabelText("Tarjeta correcta"), { target: { value: "" } });
  expect(screen.queryByRole("region")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(close).toHaveBeenCalledTimes(1); expect(client.paymentCorrectionApply).not.toHaveBeenCalled();
});
it("shows preview errors without enabling writes, and does not queue offline operations", async () => {
  vi.mocked(client.paymentCorrectionPreview).mockRejectedValueOnce(new Error("Saldos cambiaron"));
  render(<PaymentCorrectionDialog movementId={movementId} client={client} onClose={() => {}} onSaved={() => {}} />);
  await screen.findByRole("option", { name: /Visa/ });
  fireEvent.change(screen.getByLabelText("Tarjeta correcta"), { target: { value: cardId } });
  fireEvent.click(screen.getByRole("button", { name: "Revisar corrección" }));
  await screen.findByText("Saldos cambiaron");
  expect(screen.getByRole("button", { name: "Confirmar corrección de pago" })).toBeDisabled();
  await review(); fireEvent.change(screen.getByLabelText("Motivo de la corrección"), { target: { value: "Fue Visa" } });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar corrección de pago" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Conectate/);
  expect(client.paymentCorrectionApply).not.toHaveBeenCalled();
});
