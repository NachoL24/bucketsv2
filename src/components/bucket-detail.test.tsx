/** @vitest-environment jsdom */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const { bucketDetail, overview, submitBudget, releaseBudget } = vi.hoisted(() => ({
  submitBudget: vi.fn(),
  releaseBudget: vi.fn(),
  bucketDetail: vi.fn(),
  overview: vi.fn(),
}));
vi.mock("@/trpc/react", () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  const invalidate = vi.fn();
  return {
    api: {
      useUtils: () => ({
        bucket: { detail: { invalidate } },
        overview: { get: { invalidate } },
        movement: { list: { invalidate } },
      }),
      bucket: {
        detail: { useQuery: bucketDetail },
        fund: { useMutation: mutation },
        releaseBudget: { useMutation: () => ({ mutate: releaseBudget, isPending: false }) },
        fundBudget: { useMutation: () => ({ mutate: submitBudget, isPending: false }) },
        update: { useMutation: mutation },
        archive: { useMutation: mutation },
        convert: { useMutation: mutation },
        withdraw: { useMutation: mutation },
        convertPaymentSlice: { useMutation: mutation },
        paymentReleaseForeignSlice: { useMutation: mutation },
        paymentWithdrawExcess: { useMutation: mutation },
        paymentCover: { useMutation: mutation },
      },
      overview: { get: { useQuery: overview } },
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { BucketDetail } from "./bucket-detail";

const bucket = {
  id: "bucket-1",
  name: "Travel",
  currency: "ARS",
  monthlyTarget: "50000",
  goalTarget: "100000",
  goalDeadline: null,
  available: "32000",
  isPaymentBucket: false,
  funding: [{ sourceCurrency: "ARS", amount: "50000" }],
  history: [{
    month: "2026-10-01",
    allocated: "50000",
    transferred: "0",
    spent: "18000",
    available: "32000",
  }],
  firm: "32000",
  slices: [],
  debt: null,
  fxRateUsdArs: null,
  movements: [],
};

describe("BucketDetail monthly history on narrow screens", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bucketDetail.mockReturnValue({ data: bucket, isLoading: false, error: null });
    overview.mockReturnValue({ data: { accounts: [], buckets: [] }, isLoading: false });
  });

  it("uses the funded balance and offers only ARS for an ordinary budget", () => {
    bucketDetail.mockReturnValue({ data: { ...bucket, available: "-125000",
      budgetAssignment: { status: "estimated", budgetBuckets: [{ id: bucket.id, estimatedBudgetArs: "0", spendableArs: "0" }] },
    }, isLoading: false, error: null });
    overview.mockReturnValue({ data: { accounts: [{ id: "usd", name: "USD", currency: "USD", type: "wallet" }, { id: "ars", name: "ARS", currency: "ARS", type: "bank" }], buckets: [] } });
    render(<BucketDetail id={bucket.id} />);
    expect(screen.getByText("Presupuesto en ARS · disponible para gastar")).toBeInTheDocument();
    expect(screen.queryByText("¿Con qué moneda fondeás?")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Fondear este mes (ARS)"), { target: { value: "50000" } });
    fireEvent.click(screen.getByRole("button", { name: "Fondear" }));
    expect(submitBudget).toHaveBeenCalledWith({bucketId: bucket.id, amountArs: "50000", clientMutationId: expect.any(String)});
  });
  it("offers a peso release for fixed-only funds", () => {
    bucketDetail.mockReturnValue({ data: { ...bucket, available: "0", funding: [],
      budgetAssignment: { status: "estimated", budgetBuckets: [{ id: bucket.id, estimatedBudgetArs: "50000", spendableArs: "50000" }] },
    }, isLoading: false, error: null });
    render(<BucketDetail id={bucket.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Sacar a Para asignar" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Monto a devolver (ARS)"), { target: { value: "20000" } });
    expect(within(dialog).queryByLabelText("Moneda")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Devolver" }));
    expect(releaseBudget).toHaveBeenCalledWith({ bucketId: bucket.id, amountArs: "20000", clientMutationId: expect.any(String) });
  });
  it("keeps all monthly columns reachable through an accessible horizontal scroller", () => {
    render(<BucketDetail id={bucket.id} />);

    const region = screen.getByRole("region", { name: "Histórico mensual" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveClass("overflow-x-auto");
    expect(region).not.toHaveClass("overflow-hidden");

    const table = within(region).getByRole("table");
    expect(table).toHaveClass("min-w-[38rem]");
    for (const label of ["Mes", "Asignado", "Movido", "Gastado", "Disponible"]) {
      expect(within(table).getByRole("columnheader", { name: label })).toBeInTheDocument();
    }
    expect(within(table).getByText("2026-10")).toBeInTheDocument();
    expect(within(table).getByText(/18\.000,00/)).toBeInTheDocument();
  });
});
