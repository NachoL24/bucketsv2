/** @vitest-environment jsdom */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const { accountDetail } = vi.hoisted(() => ({ accountDetail: vi.fn() }));
vi.mock("@/trpc/react", () => ({
  api: { account: { detail: { useQuery: accountDetail } } },
}));

import { AccountDetail } from "./account-detail";

const account = {
  id: "account-1",
  name: "Everyday",
  type: "bank",
  currency: "ARS",
  balance: "1250",
  movements: [
    {
      id: "income-1",
      type: "income",
      occurredAt: "2026-10-19T12:00:00.000Z",
      description: "A long description that should wrap independently from its amount",
      amount: "25000",
      currency: "ARS",
      counterpartAccountName: null,
      counterpartBucketName: null,
    },
    {
      id: "expense-1",
      type: "expense",
      occurredAt: "2026-10-18T12:00:00.000Z",
      description: "Rent",
      amount: "-25000",
      currency: "ARS",
      counterpartAccountName: null,
      counterpartBucketName: null,
    },
  ],
};

describe("AccountDetail narrow movement rows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accountDetail.mockReturnValue({ isLoading: false, data: account });
  });

  it("keeps currency and sign attached to the positive amount", () => {
    render(<AccountDetail id={account.id} />);

    const amount = screen.getByText(/\+\s*\$\s*25\.000,00/);
    expect(amount).toHaveClass("whitespace-nowrap");
    expect(amount).toHaveClass("shrink-0");
  });

  it("keeps the currency and negative sign attached for expenses", () => {
    render(<AccountDetail id={account.id} />);

    const amount = screen.getByText(/\$\s*-25\.000,00/);
    expect(amount).toHaveClass("whitespace-nowrap");
    expect(amount).toHaveClass("shrink-0");
  });
});
