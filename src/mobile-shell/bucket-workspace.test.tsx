/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NativeBucketCreate, NativeBucketDetail } from "./bucket-workspace";

const bucket = {
  id: "bucket-1",
  name: "Travel",
  currency: "ARS" as const,
  monthlyTarget: "250",
  goalTarget: "800",
  goalDeadline: "2026-12-31",
  available: "180",
  isPaymentBucket: false,
  funding: [{ sourceCurrency: "ARS" as const, amount: "250" }],
  history: [{ month: "2026-10-01", allocated: "250", transferred: "0", spent: "70", available: "180" }],
  firm: "180",
  slices: [],
  debt: null,
  fxRateUsdArs: "1200",
  movements: [{
    id: "movement-1",
    type: "expense",
    occurredAt: "2026-10-12T12:00:00.000Z",
    description: "Train tickets",
    firmDelta: "-70",
    reserveDelta: null,
    reserveCurrency: null,
    counterpartAccountName: null,
    counterpartBucketName: null,
  }],
};

function makeClient() {
  return {
    bucketPreviewPaymentRelease: vi.fn(),
    bucketReleasePaymentReserve: vi.fn(),
    bucketCreate: vi.fn().mockResolvedValue({ id: "bucket-new" }),
    bucketDetail: vi.fn().mockResolvedValue(bucket),
    bucketUpdate: vi.fn().mockResolvedValue({ id: bucket.id }),
    bucketArchive: vi.fn().mockResolvedValue({ id: bucket.id }),
    bucketReleaseBudget: vi.fn().mockResolvedValue({ success: true }),
    bucketFundBudget: vi.fn().mockResolvedValue({ id: bucket.id }),
    bucketFund: vi.fn().mockResolvedValue({ id: bucket.id }),
    bucketReassign: vi.fn().mockResolvedValue({ ok: true }),
    bucketWithdraw: vi.fn().mockResolvedValue({ ok: true }),
    bucketConvert: vi.fn().mockResolvedValue({ id: "exchange-1" }),
    bucketConvertPaymentSlice: vi.fn().mockResolvedValue({ id: "exchange-2" }),
    bucketPaymentReleaseForeignSlice: vi.fn().mockResolvedValue({ ok: true }),
    bucketPaymentWithdrawExcess: vi.fn().mockResolvedValue({ ok: true }),
    bucketPaymentCover: vi.fn().mockResolvedValue({ ok: true }),
  };
}

function openSecondaryActions() {
  const trigger = screen.getByRole("button", { name: "Más acciones" });
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
}

describe("NativeBucketDetail", () => {
  it("loads server-computed bucket availability, monthly history, and movement history", async () => {
    const client = makeClient();
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    expect(await screen.findByRole("heading", { name: "Travel" })).toBeInTheDocument();
    expect(screen.getAllByText(/180,00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Train tickets/)).toBeInTheDocument();
    expect(screen.getByText("2026-10")).toBeInTheDocument();
    expect(client.bucketDetail).toHaveBeenCalledWith({ id: bucket.id });
  });

  it("keeps availability and funding in context while grouping secondary bucket actions", async () => {
    const client = makeClient();
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
    expect(screen.getAllByText(/180,00/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Fondear" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Más acciones"));
    expect(screen.getByRole("button", { name: "Editar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Devolver a Para asignar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reasignar a otro bucket" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archivar" })).toBeInTheDocument();
  });

  it("funds the selected bucket through the canonical server operation", async () => {
    const client = makeClient();
    const onRefresh = vi.fn();
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} onRefresh={onRefresh} />);

    await screen.findByRole("heading", { name: "Travel" });
    fireEvent.click(screen.getByRole("button", { name: "Fondear" }));
    await screen.findByLabelText("Fondear este mes");
    fireEvent.change(screen.getByLabelText("Fondear este mes"), { target: { value: "45" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Fondear" })[1]);

    await waitFor(() => expect(client.bucketFund).toHaveBeenCalledWith({ bucketId: bucket.id, amount: "45" }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it("uses the unified peso assignment and hides the currency selector for an ordinary envelope", async () => {
    const client = makeClient();
    const onRefresh = vi.fn();
    client.bucketDetail.mockResolvedValue({ ...bucket, currency: "USD", available: "-100",
      budgetAssignment: { status: "estimated", closeMonth: "2026-11", toAssignArs: "250000", totalSpendableArs: "250000",
        missingCoverageArs: "0", shortfallBeforeSpendingArs: "0", deductions: {},
        budgetBuckets: [{ id: bucket.id, name: bucket.name, nativeCurrency: "USD", nativeAvailable: "-100", estimatedBudgetArs: "0", spendableArs: "0" }] },
    });
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[
      {id: "usd", name: "USD", currency: "USD", type: "wallet"},
      {id: "ars", name: "ARS", currency: "ARS", type: "bank"},
    ]} buckets={[]} onRefresh={onRefresh} />);
    await screen.findByRole("heading", { name: "Travel" });
    expect(screen.getByText("Presupuesto en ARS · disponible para gastar")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fondear" }));
    fireEvent.change(screen.getByLabelText("Fondear este mes (ARS)"), { target: { value: "45000" } });
    expect(screen.queryByText("¿Con qué moneda fondeás?")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Fondear" })[1]);
    await waitFor(() => expect(client.bucketFundBudget).toHaveBeenCalledWith({ bucketId: bucket.id, amountArs: "45000", clientMutationId: expect.any(String) }));
    expect(client.bucketFund).not.toHaveBeenCalled();
  });

  it("returns fixed assignments even without a native funding slice", async () => {
    const client = makeClient();
    client.bucketDetail.mockResolvedValue({ ...bucket, available: "0", funding: [],
      budgetAssignment: { status: "estimated", budgetBuckets: [{ id: bucket.id, estimatedBudgetArs: "50000", spendableArs: "50000" }] },
    });
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);
    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Devolver a Para asignar" }));
    expect(screen.queryByLabelText("Moneda de origen")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Monto a devolver (ARS)"), { target: { value: "50001" } });
    expect(screen.getByRole("button", { name: "Devolver" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Monto a devolver (ARS)"), { target: { value: "20000" } });
    fireEvent.click(screen.getByRole("button", { name: "Devolver" }));
    await waitFor(() => expect(client.bucketReleaseBudget).toHaveBeenCalledWith({ bucketId: bucket.id, amountArs: "20000", clientMutationId: expect.any(String) }));
    expect(client.bucketWithdraw).not.toHaveBeenCalled();
  });

  it("updates name and target values without locally changing calculated balances", async () => {
    const client = makeClient();
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Nombre del bucket"), { target: { value: "Holiday" } });
    fireEvent.change(screen.getByLabelText("Meta mensual"), { target: { value: "300" } });
    fireEvent.change(screen.getByLabelText("Meta objetivo"), { target: { value: "900" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar bucket" }));

    await waitFor(() => expect(client.bucketUpdate).toHaveBeenCalledWith({
      id: bucket.id,
      name: "Holiday",
      monthlyTarget: "300",
      goalTarget: "900",
      goalDeadline: "2026-12-31",
    }));
  });

  it("shows and saves the existing goal deadline without dropping the bucket target", async () => {
    const client = makeClient();
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));

    expect(screen.getByLabelText("Fecha objetivo")).toHaveValue("2026-12-31");
    fireEvent.change(screen.getByLabelText("Fecha objetivo"), { target: { value: "2027-01-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar bucket" }));

    await waitFor(() => expect(client.bucketUpdate).toHaveBeenCalledWith({
      id: bucket.id,
      name: bucket.name,
      monthlyTarget: bucket.monthlyTarget,
      goalTarget: bucket.goalTarget,
      goalDeadline: "2027-01-15",
    }));
  });

  it("clears a goal deadline explicitly without clearing the goal target", async () => {
    const client = makeClient();
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Fecha objetivo"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar bucket" }));

    await waitFor(() => expect(client.bucketUpdate).toHaveBeenCalledWith({
      id: bucket.id,
      name: bucket.name,
      monthlyTarget: bucket.monthlyTarget,
      goalTarget: bucket.goalTarget,
      goalDeadline: null,
    }));
  });

  it("submits the displayed default funding currency when returning funds", async () => {
    const client = makeClient();
    const fundedBucket = {
      ...bucket,
      funding: [
        { sourceCurrency: "ARS" as const, amount: "180" },
        { sourceCurrency: "USD" as const, amount: "10" },
      ],
    };
    client.bucketDetail.mockResolvedValue(fundedBucket);
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Devolver a Para asignar" }));
    expect(screen.getByLabelText("Moneda de origen")).toHaveValue("ARS");
    fireEvent.change(screen.getByLabelText("Monto a devolver"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Devolver" }));

    await waitFor(() => expect(client.bucketWithdraw).toHaveBeenCalledWith({
      bucketId: bucket.id,
      sourceCurrency: "ARS",
      amount: "12",
    }));
  });

  it("submits displayed default reservation currency and account choices without reselection", async () => {
    const client = makeClient();
    client.bucketDetail.mockResolvedValue({
      ...bucket,
      funding: [{ sourceCurrency: "USD", amount: "25" }],
    });
    const accounts = [
      { id: "usd-account", name: "Dólares", currency: "USD" as const, type: "checking" },
      { id: "ars-account", name: "Pesos", currency: "ARS" as const, type: "checking" },
    ];
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={accounts} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Convertir reserva" }));
    expect(screen.getByLabelText("Moneda reservada")).toHaveValue("USD");
    expect(screen.getByLabelText("Cuenta de origen")).toHaveValue("usd-account");
    expect(screen.getByLabelText("Cuenta de destino")).toHaveValue("ars-account");
    fireEvent.change(screen.getByLabelText("Monto a convertir"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText(/Cotización/), { target: { value: "1200" } });
    const submit = screen.getByRole("button", { name: "Convertir reserva" });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    await waitFor(() => expect(client.bucketConvert).toHaveBeenCalledWith({
      bucketId: bucket.id,
      sourceCurrency: "USD",
      amount: "10",
      rate: "1200",
      fromAccountId: "usd-account",
      toAccountId: "ars-account",
    }));
  });

  it("isolates detail edits and in-flight action completion when the bucket ID changes", async () => {
    const client = makeClient();
    let finishOldUpdate!: (value: { id: string }) => void;
    client.bucketDetail.mockImplementation(async ({ id }) => ({
      ...bucket,
      id,
      name: id === bucket.id ? "Travel" : "New bucket",
    }));
    client.bucketUpdate.mockImplementation(() => new Promise((resolve) => { finishOldUpdate = resolve; }));
    const onRefresh = vi.fn();
    const view = render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} onRefresh={onRefresh} />);

    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Nombre del bucket"), { target: { value: "Old bucket edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar bucket" }));
    await waitFor(() => expect(client.bucketUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: bucket.id })));

    view.rerender(<NativeBucketDetail client={client} id="bucket-2" accounts={[]} buckets={[]} onRefresh={onRefresh} />);
    await screen.findByRole("heading", { name: "New bucket" });
    // The old edit panel may still be open; reopen it so it is seeded from bucket 2.
    if (screen.queryByLabelText("Nombre del bucket")) {
      openSecondaryActions();
      fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    }
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    expect(screen.getByLabelText("Nombre del bucket")).toHaveValue("New bucket");

    await act(async () => finishOldUpdate({ id: bucket.id }));
    await waitFor(() => expect(client.bucketDetail).toHaveBeenCalledWith({ id: "bucket-2" }));
    expect(screen.getByLabelText("Nombre del bucket")).toHaveValue("New bucket");
    expect(screen.getByRole("button", { name: "Guardar bucket" })).toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("resets the open action and form values when switching to another bucket", async () => {
    const client = makeClient();
    client.bucketDetail.mockImplementation(async ({ id }) => ({
      ...bucket,
      id,
      name: id === bucket.id ? "Travel" : "New bucket",
    }));
    const view = render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Devolver a Para asignar" }));
    fireEvent.change(screen.getByLabelText("Monto a devolver"), { target: { value: "99" } });

    view.rerender(<NativeBucketDetail client={client} id="bucket-2" accounts={[]} buckets={[]} />);
    await screen.findByRole("heading", { name: "New bucket" });
    expect(screen.queryByLabelText("Monto a devolver")).not.toBeInTheDocument();
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Devolver a Para asignar" }));
    expect(screen.getByLabelText("Monto a devolver")).toHaveValue("");
  });

  it("hides the previous bucket while the new detail loads and ignores its late response", async () => {
    const client = makeClient();
    let finishFirstLoad!: (result: typeof bucket) => void;
    let finishSecondLoad!: (result: typeof bucket) => void;
    client.bucketDetail.mockImplementation(({ id }) => new Promise((resolve) => {
      if (id === bucket.id) finishFirstLoad = resolve;
      else finishSecondLoad = resolve;
    }));
    const view = render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);
    await waitFor(() => expect(client.bucketDetail).toHaveBeenCalledWith({ id: bucket.id }));

    view.rerender(<NativeBucketDetail client={client} id="bucket-2" accounts={[]} buckets={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent("Cargando bucket");
    expect(screen.queryByRole("heading", { name: "Travel" })).not.toBeInTheDocument();

    await act(async () => finishSecondLoad({ ...bucket, id: "bucket-2", name: "New bucket" }));
    expect(await screen.findByRole("heading", { name: "New bucket" })).toBeInTheDocument();
    await act(async () => finishFirstLoad({ ...bucket, name: "Stale response" }));
    expect(screen.getByRole("heading", { name: "New bucket" })).toBeInTheDocument();
  });

  it("does not show an old bucket action error on the newly selected bucket", async () => {
    const client = makeClient();
    let rejectOldUpdate!: (cause: Error) => void;
    client.bucketDetail.mockImplementation(async ({ id }) => ({
      ...bucket,
      id,
      name: id === bucket.id ? "Travel" : "New bucket",
    }));
    client.bucketUpdate.mockImplementation(() => new Promise((_resolve, reject) => { rejectOldUpdate = reject; }));
    const view = render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar bucket" }));
    await waitFor(() => expect(client.bucketUpdate).toHaveBeenCalled());

    view.rerender(<NativeBucketDetail client={client} id="bucket-2" accounts={[]} buckets={[]} />);
    await screen.findByRole("heading", { name: "New bucket" });
    openSecondaryActions();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Nombre del bucket"), { target: { value: "New bucket draft" } });
    await act(async () => rejectOldUpdate(new Error("Old bucket update failed")));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Nombre del bucket")).toHaveValue("New bucket draft");
  });
});

describe("NativeBucketCreate", () => {
  it("keeps the optional deadline available before entering the goal target", async () => {
    const client = { bucketCreate: vi.fn().mockResolvedValue({ id: "bucket-new" }) };
    render(<NativeBucketCreate client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Nuevo bucket" }));

    expect(await screen.findByLabelText("Fecha objetivo (opcional)")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Home" } });
    fireEvent.change(screen.getByLabelText("Fecha objetivo (opcional)"), { target: { value: "2027-06-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear bucket" }));

    await waitFor(() => expect(client.bucketCreate).toHaveBeenCalledWith({
      name: "Home",
      currency: "ARS",
      goalDeadline: "2027-06-01",
    }));
  });
});

it("offers the shared reserve review even when foreign funds are the only coverage", async () => {
  const client = makeClient();
  client.bucketDetail.mockResolvedValue({ ...bucket, isPaymentBucket: true, firm: "0", debt: "120000", available: "240000", slices: [{ currency: "USD", amount: "200" }] });
  client.bucketPreviewPaymentRelease.mockResolvedValue({ bucketId: bucket.id, cardId: "card", currency: "ARS", sourceCurrency: "USD", debt: "120000", firm: "0", reserved: "200", coverage: "240000", maxRelease: "100", remainingAtMax: "100", fxRateUsdArs: "1200", sourceToCardRate: "1200", usesEstimate: true, status: "available", previewToken: "a".repeat(64) });
  render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Ajustar reserva" }));
  expect(await screen.findByRole("dialog")).toHaveTextContent("Ajustar reserva en USD");
  expect(await screen.findByRole("button", { name: "Liberar USD 100,0000" })).toBeEnabled();
  expect(client.bucketPaymentReleaseForeignSlice).not.toHaveBeenCalled();
});
it("recovers a lost full-release response after remount even when the foreign slice disappeared", async () => {
  sessionStorage.clear();
  const client = makeClient();
  const token = "a".repeat(64);
  const releasePreview = { bucketId: bucket.id, cardId: "card", currency: "ARS", sourceCurrency: "USD", debt: "0", firm: "0", reserved: "200", coverage: null, maxRelease: "200", remainingAtMax: "0", fxRateUsdArs: null, sourceToCardRate: null, usesEstimate: false, status: "available", previewToken: token };
  client.bucketDetail.mockResolvedValue({ ...bucket, isPaymentBucket: true, firm: "0", debt: "0", available: "0", slices: [{ currency: "USD", amount: "200" }] });
  client.bucketPreviewPaymentRelease.mockResolvedValue(releasePreview);
  client.bucketReleasePaymentReserve.mockRejectedValueOnce(new TypeError("Respuesta perdida")).mockResolvedValue({ movementId: "release-1", releasedAmount: "200" });
  const first = render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Ajustar reserva" }));
  fireEvent.click(await screen.findByRole("button", { name: "Liberar USD 200,0000" }));
  await screen.findByText("Respuesta perdida"); first.unmount();
  client.bucketDetail.mockResolvedValue({ ...bucket, isPaymentBucket: true, firm: "0", debt: "0", available: "0", slices: [] });
  client.bucketPreviewPaymentRelease.mockResolvedValue({ ...releasePreview, reserved: "0", maxRelease: "0", status: "no_excess" });
  render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Revisar ajuste pendiente" }));
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar la misma operación" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Liberaste USD 200,0000");
  expect(client.bucketReleasePaymentReserve.mock.calls[0]).toEqual(client.bucketReleasePaymentReserve.mock.calls[1]);
  expect(sessionStorage.length).toBe(0);
});
