/** @vitest-environment jsdom */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

const { bucketDetail, overview } = vi.hoisted(() => ({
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
