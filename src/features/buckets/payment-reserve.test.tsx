// @vitest-environment jsdom
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { FeatureRequestError } from "@/features/shared/client";
import { PaymentReserveDialog, PaymentReserveSummary, formatReserveAmount, type PaymentReserveClient } from "./payment-reserve";

const bucketId = "00000000-0000-4000-8000-000000000001";
const preview = { bucketId, cardId: "00000000-0000-4000-8000-000000000002", currency: "ARS" as const,
  sourceCurrency: "USD" as const, debt: "150000", coverageDebt: "150000", futureCommitment: "0", firm: "10000", reserved: "200", coverage: "250000",
  maxRelease: "83.3333", remainingAtMax: "116.6667", fxRateUsdArs: "1200", sourceToCardRate: "1200",
  usesEstimate: true, status: "available" as const, previewToken: "a".repeat(64) };
const result = { movementId: "release-1", releasedAmount: "83.3333", sourceCurrency: "USD" as const,
  clientMutationId: "00000000-0000-4000-8000-000000000003", before: preview, after: { ...preview, reserved: "116.6667" } };
let client: PaymentReserveClient;
beforeEach(() => {
  sessionStorage.clear();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  client = { bucketPreviewPaymentRelease: vi.fn().mockResolvedValue(preview), bucketReleasePaymentReserve: vi.fn().mockResolvedValue(result) };
});
function show(props: Partial<React.ComponentProps<typeof PaymentReserveDialog>> = {}) {
  return render(<PaymentReserveDialog bucketId={bucketId} sourceCurrency="USD" client={client} onClose={() => {}} onSaved={() => {}} {...props} />);
}
async function ready() { return screen.findByLabelText("Monto a liberar (USD)"); }

it("shows exact maximum, unchanged debt, and conservative residual, then confirms once", async () => {
  const saved = vi.fn(); show({ onSaved: saved }); await ready();
  expect(screen.getByText(/Máximo estimado/)).toHaveTextContent("USD 83,3333");
  expect(screen.getByText("USD 116,6667")).toBeInTheDocument();
  expect(screen.getByText(/sin cambios/)).toHaveTextContent("150.000,00");
  expect(screen.getByText(/podría faltar dinero/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Liberaste USD 83,3333");
  expect(client.bucketReleasePaymentReserve).toHaveBeenCalledWith(expect.objectContaining({ bucketId, sourceCurrency: "USD", amount: "83.3333", previewToken: preview.previewToken, clientMutationId: expect.any(String) }));
  expect(saved).toHaveBeenCalledTimes(1);
});
it("accepts a smaller comma-decimal amount, rejects excess and precision overflow", async () => {
  show(); const input = await ready();
  fireEvent.change(input, { target: { value: "84" } }); expect(screen.getByRole("button", { name: "Liberar USD" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "20,12345" } }); expect(screen.getByRole("button", { name: "Liberar USD" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "20,125" } });
  expect(screen.getByText("USD 179,8750")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Liberar USD 20,1250" }));
  await screen.findByRole("status");
  expect(client.bucketReleasePaymentReserve).toHaveBeenCalledWith(expect.objectContaining({ amount: "20.125" }));
});
it.each(["missing_fx", "no_excess"] as const)("explains %s without offering confirmation", async status => {
  vi.mocked(client.bucketPreviewPaymentRelease).mockResolvedValue({ ...preview, status, maxRelease: "0", usesEstimate: true, coverage: null, sourceToCardRate: null, fxRateUsdArs: null });
  show(); await screen.findByRole("region", { name: "Vista previa de reserva" });
  expect(screen.queryByLabelText("Monto a liberar (USD)")).toBeNull();
  expect(screen.queryByRole("button", { name: /^Liberar/ })).toBeNull();
});
it("holds the exact request after a lost response and prevents edits/cancel until retry", async () => {
  vi.mocked(client.bucketReleasePaymentReserve).mockRejectedValueOnce(new TypeError("Respuesta perdida"));
  const close = vi.fn(); show({ onClose: close }); const input = await ready();
  fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  await screen.findByText("Respuesta perdida"); expect(input).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancelar" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Cerrar" })).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" }); expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Reintentar la misma operación" }));
  await screen.findByRole("status");
  expect(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[0]).toEqual(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[1]);
});
it("replaces a stale preview only after review and creates a fresh mutation identity", async () => {
  vi.mocked(client.bucketReleasePaymentReserve).mockRejectedValueOnce(new FeatureRequestError("La reserva cambió", 409));
  const fresh = { ...preview, maxRelease: "70", previewToken: "b".repeat(64) };
  vi.mocked(client.bucketPreviewPaymentRelease).mockResolvedValueOnce(preview).mockResolvedValue(fresh);
  show(); await ready(); fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  await screen.findByText("La reserva cambió"); expect(screen.getByLabelText("Monto a liberar (USD)")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Revisar de nuevo" }));
  fireEvent.click(await screen.findByRole("button", { name: "Liberar USD 70,0000" })); await screen.findByRole("status");
  const calls = vi.mocked(client.bucketReleasePaymentReserve).mock.calls.map(([input]) => input as {clientMutationId:string;previewToken:string});
  expect(calls[1].clientMutationId).not.toBe(calls[0].clientMutationId); expect(calls[1].previewToken).toBe(fresh.previewToken);
});
it("prevents duplicate submits and closing while the result is pending", async () => {
  let resolve!: (value: typeof result) => void;
  vi.mocked(client.bucketReleasePaymentReserve).mockReturnValue(new Promise(done => { resolve = done; }));
  const close = vi.fn(); show({ onClose: close }); await ready(); const button = screen.getByRole("button", { name: "Liberar USD 83,3333" });
  fireEvent.click(button); fireEvent.click(button); fireEvent.keyDown(document, { key: "Escape" });
  expect(client.bucketReleasePaymentReserve).toHaveBeenCalledTimes(1); expect(close).not.toHaveBeenCalled();
  await act(async () => resolve(result)); expect(await screen.findByRole("status")).toBeTruthy();
});
it("cancels without writing and blocks submission offline", async () => {
  const close = vi.fn(); show({ onClose: close }); await ready();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Conectate"); expect(client.bucketReleasePaymentReserve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(close).toHaveBeenCalledTimes(1);
});
it("ignores a late preview from a previous bucket", async () => {
  let resolve!: (value: typeof preview) => void;
  vi.mocked(client.bucketPreviewPaymentRelease).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const view = show();
  const next = "00000000-0000-4000-8000-000000000099";
  vi.mocked(client.bucketPreviewPaymentRelease).mockResolvedValueOnce({ ...preview, bucketId: next, maxRelease: "10" });
  view.rerender(<PaymentReserveDialog bucketId={next} sourceCurrency="USD" client={client} onClose={() => {}} onSaved={() => {}} />);
  await screen.findByRole("button", { name: "Liberar USD 10,0000" });
  await act(async () => resolve(preview));
  expect(screen.getByLabelText("Monto a liberar (USD)")).toHaveValue("10");
});
it("does not invoke completion after unmounting while a mutation is pending", async () => {
  let resolve!: (value: typeof result) => void;
  vi.mocked(client.bucketReleasePaymentReserve).mockReturnValue(new Promise(done => { resolve = done; }));
  const saved = vi.fn(); const view = show({ onSaved: saved }); await ready();
  fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" })); view.unmount();
  await act(async () => resolve(result)); expect(saved).not.toHaveBeenCalled();
});
it("shows foreign coverage as an estimate, not as converted or paid money", () => {
  render(<PaymentReserveSummary currency="ARS" firm="10000" debt="150000" slices={[{ currency: "USD", amount: "200" }]} fxRateUsdArs="1200" />);
  expect(screen.getByText(/Cobertura estimada/)).toHaveTextContent("250.000,00");
  expect(screen.getByText(/no es dinero convertido/)).toBeInTheDocument();
  expect(formatReserveAmount("1234.5678", "USD")).toBe("USD 1.234,5678");
});
it("restores the identical pending operation after remount instead of taking another preview", async () => {
  vi.mocked(client.bucketReleasePaymentReserve).mockRejectedValueOnce(new TypeError("Respuesta perdida"));
  const first = show(); await ready(); fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  await screen.findByText("Respuesta perdida"); first.unmount();
  show(); await screen.findByRole("button", { name: "Reintentar la misma operación" });
  expect(client.bucketPreviewPaymentRelease).toHaveBeenCalledTimes(2);
  expect(sessionStorage.getItem(`buckets:payment-reserve:${bucketId}:USD`)).not.toContain("reserved");
  fireEvent.click(screen.getByRole("button", { name: "Reintentar la misma operación" })); await screen.findByRole("status");
  expect(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[0]).toEqual(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[1]);
  expect(sessionStorage.length).toBe(0);
});
it("does not restore a pending payload without a fresh authorized preview", async () => {
  sessionStorage.setItem(`buckets:payment-reserve:${bucketId}:USD`, JSON.stringify({ version: 1, request: { bucketId, sourceCurrency: "USD", amount: "20", previewToken: preview.previewToken, clientMutationId: crypto.randomUUID() } }));
  vi.mocked(client.bucketPreviewPaymentRelease).mockRejectedValue(new FeatureRequestError("No autorizado", 403));
  show(); expect(await screen.findByRole("alert")).toHaveTextContent("No autorizado");
  expect(screen.queryByRole("region", { name: "Vista previa de reserva" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Reintentar la misma operación" })).toBeNull();
  expect(client.bucketReleasePaymentReserve).not.toHaveBeenCalled();
});
it("offers retry of an old operation even if the new authorized state has no surplus", async () => {
  vi.mocked(client.bucketReleasePaymentReserve).mockRejectedValueOnce(new TypeError("Respuesta perdida"));
  const first = show(); await ready(); fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  await screen.findByText("Respuesta perdida"); first.unmount();
  vi.mocked(client.bucketPreviewPaymentRelease).mockResolvedValue({ ...preview, reserved: "116.6667", status: "no_excess", maxRelease: "0" });
  show(); fireEvent.click(await screen.findByRole("button", { name: "Reintentar la misma operación" })); await screen.findByRole("status");
  expect(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[0]).toEqual(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[1]);
});
it.each([400, 401, 403, 404, 422])("allows leaving a definite HTTP %s rejection and clears the saved request", async status => {
  vi.mocked(client.bucketReleasePaymentReserve).mockRejectedValue(new FeatureRequestError("Reserva no disponible", status));
  const close = vi.fn(); show({ onClose: close }); await ready();
  fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  await screen.findByText("Reserva no disponible");
  expect(screen.getByRole("button", { name: "Revisar de nuevo" })).toBeEnabled();
  expect(sessionStorage.length).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(close).toHaveBeenCalledOnce();
});
it.each([408, 500, 503])("retains the same request for uncertain HTTP %s", async status => {
  vi.mocked(client.bucketReleasePaymentReserve).mockRejectedValueOnce(new FeatureRequestError("No se pudo confirmar", status));
  show(); await ready(); fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar la misma operación" })); await screen.findByRole("status");
  expect(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[0]).toEqual(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[1]);
});
it("does not discard an earlier uncertain operation when its retry is rejected by authentication", async () => {
  vi.mocked(client.bucketReleasePaymentReserve).mockRejectedValueOnce(new TypeError("Respuesta perdida")).mockRejectedValueOnce(new FeatureRequestError("Sesión expirada", 401));
  const close = vi.fn(); show({ onClose: close }); await ready(); fireEvent.click(screen.getByRole("button", { name: "Liberar USD 83,3333" }));
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar la misma operación" }));
  await screen.findByText("Sesión expirada");
  expect(sessionStorage.length).toBe(1); expect(screen.getByLabelText("Monto a liberar (USD)")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(close).toHaveBeenCalledOnce();
  expect(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[0]).toEqual(vi.mocked(client.bucketReleasePaymentReserve).mock.calls[1]);
});
