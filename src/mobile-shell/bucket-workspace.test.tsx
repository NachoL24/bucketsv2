/**
 * @vitest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    bucketCreate: vi.fn().mockResolvedValue({ id: "bucket-new" }),
    bucketDetail: vi.fn().mockResolvedValue(bucket),
    bucketUpdate: vi.fn().mockResolvedValue({ id: bucket.id }),
    bucketArchive: vi.fn().mockResolvedValue({ id: bucket.id }),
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

  it("updates name and target values without locally changing calculated balances", async () => {
    const client = makeClient();
    render(<NativeBucketDetail client={client} id={bucket.id} accounts={[]} buckets={[]} />);

    await screen.findByRole("heading", { name: "Travel" });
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
