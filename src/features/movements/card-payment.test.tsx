// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CardPaymentForm, CardPaymentImpact, type CardPaymentClient } from "./card-payment";
import { SharedMovementForm } from "./shared-form";
import { FeatureRequestError } from "@/features/shared/client";
import type { CardPaymentPreview } from "@/server/services/card-payment";
import type { MovementOptions } from "./command";
const bank = "11111111-1111-4111-8111-111111111111", card = "22222222-2222-4222-8222-222222222222";
const options: MovementOptions = { accounts: [{ id: bank, name: "Banco sintético", type: "bank", currency: "ARS" }, { id: card, name: "Visa sintética", type: "credit_card", currency: "ARS" }], buckets: [], contacts: [], fxRateUsdArs: null };
const preview: CardPaymentPreview = {
  userId: "synthetic", account: { id: bank, name: "Banco sintético" }, card: { id: card, name: "Visa sintética" }, bucketId: "bucket",
  currency: "ARS", sourceCurrency: "USD", fxRateUsdArs: null, exchange: null,
  before: { account: "100", debt: "700", firm: "0", foreign: "1", free: "100", foreignFree: "0", coverage: null },
  after: { account: "-600", debt: "0", firm: "-600", foreign: "1", free: "0", foreignFree: "0", coverage: null },
  cover: "100", release: "0", maxRelease: "0", budgetShortfall: "600", remainingCoverageGap: null, insufficientAccount: true, previewToken: "a".repeat(64),
};
function fixture() {
  const client = { cardPaymentPreview: vi.fn().mockResolvedValue(preview), cardPaymentApply: vi.fn().mockResolvedValue({ movementId: bank, preview, reversed: false }), cardPaymentReverse: vi.fn(), cardPaymentExchanges: vi.fn().mockResolvedValue([]) } satisfies CardPaymentClient;
  const onSaved = vi.fn(), onBack = vi.fn();
  const view = render(<CardPaymentForm ownerId="synthetic" options={options} client={client} onSaved={onSaved} onBack={onBack} />);
  return { client, onSaved, onBack, view };
}
async function review() {
  fireEvent.change(screen.getByLabelText("Tarjeta"), { target: { value: card } });
  fireEvent.change(screen.getByLabelText("Cuenta del pago"), { target: { value: bank } });
  fireEvent.change(screen.getByLabelText("Importe (ARS)"), { target: { value: "700" } });
  fireEvent.click(screen.getByRole("button", { name: "Revisar pago" }));
  await screen.findByRole("button", { name: "Confirmar y registrar pago" });
}
beforeEach(() => { cleanup(); sessionStorage.clear(); });
describe("card payment UI", () => {
  it("distinguishes cash insufficiency, negative firm, foreign reserve and missing FX", () => {
    render(<CardPaymentImpact preview={preview} />);
    expect(screen.getByText(/saldo registrado de la cuenta no alcanza/)).toBeVisible();
    expect(screen.getByText(/Faltante presupuestario/)).toHaveTextContent("ARS 600,0000");
    expect(screen.getByText("Reserva en USD")).toBeVisible();
    expect(screen.getByText("Cobertura estimada")).toBeVisible();
    expect(screen.getByText("Después: Sin cotización")).toBeVisible();
  });
  it("cancels without mutation and never selects a prior exchange automatically", async () => {
    const f = fixture(); await review();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Revisar pago" })).toHaveFocus());
    expect(f.client.cardPaymentPreview.mock.calls[0][0]).not.toHaveProperty("exchange");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(f.onBack).toHaveBeenCalledOnce(); expect(f.client.cardPaymentApply).not.toHaveBeenCalled();
  });
  it("recovers the same uncertain payload after remount and excludes a different owner", async () => {
    const f = fixture(); f.client.cardPaymentApply.mockRejectedValueOnce(new Error("Respuesta perdida")); await review();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar y registrar pago" }));
    await screen.findByRole("button", { name: "Recuperar resultado del pago" });
    expect(screen.getByText(/Banco sintético → Visa sintética/)).toHaveTextContent("sin duplicarlo");
    const original = f.client.cardPaymentApply.mock.calls[0][0]; f.view.unmount();
    const other = render(<CardPaymentForm ownerId="another-user" options={options} client={f.client} onSaved={f.onSaved} onBack={f.onBack} />);
    expect(screen.queryByRole("button", { name: "Recuperar resultado del pago" })).not.toBeInTheDocument(); other.unmount();
    render(<CardPaymentForm ownerId="synthetic" options={options} client={f.client} onSaved={f.onSaved} onBack={f.onBack} />);
    fireEvent.click(await screen.findByRole("button", { name: "Recuperar resultado del pago" }));
    await screen.findByText("Pago y ajustes registrados.");
    expect(f.client.cardPaymentApply.mock.calls[1][0]).toEqual(original);
    expect(sessionStorage.getItem("buckets:card-payment:synthetic")).toBeNull();
  });
  it("keeps the confirmed receipt mounted while the shell refreshes balances", async () => {
    const f = fixture(); f.view.unmount();
    const onRefresh = vi.fn(), onPaymentSaved = vi.fn();
    render(<SharedMovementForm initialType="credit_payment" ownerId="synthetic" options={options} optionsStatus="ready" paymentClient={f.client} onPaymentSaved={onPaymentSaved} onRefresh={onRefresh} transport={{ create: vi.fn(), previewRules: vi.fn() }} />);
    await review();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar y registrar pago" }));
    await screen.findByText("Pago y ajustes registrados.");
    expect(onPaymentSaved).toHaveBeenCalledOnce();
    expect(onRefresh).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Revertir pago" })).toBeVisible();
  });
  it("returns to review after a definite stale-preview rejection", async () => {
    const f = fixture(); f.client.cardPaymentApply.mockRejectedValue(new FeatureRequestError("Los saldos cambiaron", 409)); await review();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar y registrar pago" }));
    await screen.findByRole("button", { name: "Revisar pago" });
    expect(screen.getByRole("alert")).toHaveTextContent("Los saldos cambiaron");
    expect(screen.queryByRole("button", { name: "Recuperar resultado del pago" })).not.toBeInTheDocument();
  });
});
