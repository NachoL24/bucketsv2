import { expect, it, vi } from "vitest";
import type { FeatureClient } from "@/features/shared/client";
import { createMovementFeatureClient } from "./transport";
import type { MovementCreateCommand, MovementOptions } from "./command";

it("exposes typed real feature options, command, and rule preview operations without rewriting the command", async () => {
  const options: MovementOptions = {
    accounts: [{ id: "00000000-0000-4000-8000-000000000001", name: "Banco", type: "bank", currency: "ARS" }],
    buckets: [{ id: "00000000-0000-4000-8000-000000000002", name: "Comida", currency: "ARS", firm: "100", isPaymentBucket: false }],
    contacts: [{ id: "00000000-0000-4000-8000-000000000003", name: "Ana" }],
    fxRateUsdArs: "1300",
  };
  const command: MovementCreateCommand = {
    type: "income",
    accountToId: "00000000-0000-4000-8000-000000000001",
    amountTo: "0.00001",
    clientMutationId: "00000000-0000-4000-8000-000000000001",
    origin: "mobile",
  };
  const preview = { explanation: "Review", chosen: null, summary: null };
  const client = {
    featureOptions: vi.fn().mockResolvedValue(options),
    movementCreate: vi.fn().mockResolvedValue({ id: "saved" }),
    rulesPreview: vi.fn().mockResolvedValue(preview),
  } as unknown as FeatureClient;
  const movement = createMovementFeatureClient(client);
  await expect(movement.options()).resolves.toEqual(options);
  await expect(movement.create(command)).resolves.toEqual({ id: "saved" });
  await expect(movement.previewRules(command)).resolves.toEqual(preview);
  expect(client.featureOptions).toHaveBeenCalledWith({});
  expect(client.movementCreate).toHaveBeenCalledWith(command);
  expect(client.rulesPreview).toHaveBeenCalledWith(command);
});

it("rejects malformed feature options at the transport boundary", async () => {
  const client = {
    featureOptions: vi.fn().mockResolvedValue({
      accounts: [{ id: "00000000-0000-4000-8000-000000000001", name: "Banco", type: "bank", currency: "EUR" }],
      buckets: [],
      contacts: [],
      fxRateUsdArs: "1300",
    }),
    movementCreate: vi.fn(),
    rulesPreview: vi.fn(),
  } as unknown as FeatureClient;
  await expect(createMovementFeatureClient(client).options()).rejects.toThrow();
});
