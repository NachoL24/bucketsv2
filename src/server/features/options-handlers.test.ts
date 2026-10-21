import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getOverview: vi.fn() }));
vi.mock("@/server/services/overview", () => ({ getOverview: mocks.getOverview }));
import { optionsHandlers } from "./options-handlers";

it("returns authoritative movement choices with bucket firm balance and payment flags", async () => {
  const accounts = [{ id: "a", name: "Banco", type: "bank", currency: "ARS", balance: "42" }];
  const buckets = [{ id: "b", name: "Comida", currency: "ARS", firm: "12.50", isPaymentBucket: false }];
  mocks.getOverview.mockResolvedValue({ accounts, buckets, fxRateUsdArs: "1300" });
  const db = { contact: { findMany: vi.fn().mockResolvedValue([{ id: "c", name: "Ana" }]) } } as never;
  await expect(optionsHandlers(db, "owner").featureOptions()).resolves.toEqual({
    accounts: [{ id: "a", name: "Banco", type: "bank", currency: "ARS" }],
    buckets,
    contacts: [{ id: "c", name: "Ana" }],
    fxRateUsdArs: "1300",
  });
  expect(mocks.getOverview).toHaveBeenCalledWith(db, "owner");
});
