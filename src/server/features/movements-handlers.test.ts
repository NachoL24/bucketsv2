import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createMovement: vi.fn() }));
vi.mock("@/server/services/movements", () => ({ createMovement: mocks.createMovement }));

import { movementHandlers } from "./movements-handlers";

const id = "00000000-0000-4000-8000-000000000001";
const input = {
  type: "income",
  accountToId: id,
  amountTo: "0.00001",
  occurredAt: "2026-10-19T15:00:00.000Z",
  clientMutationId: id,
  origin: "mobile",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createMovement.mockResolvedValue({ id, type: "income" });
});

it("validates a shared movement command and delegates identity, UUID and source to the canonical service", async () => {
  const db = { canonical: true } as never;
  const handlers = movementHandlers(db, "authenticated-user");
  await expect(handlers.movementCreate(input)).resolves.toEqual({ id, type: "income" });
  expect(mocks.createMovement).toHaveBeenCalledWith(db, "authenticated-user", input, { source: "mobile" });
  await expect(handlers.movementCreate({ ...input, amountTo: "0" })).rejects.toThrow();
  await expect(handlers.movementCreate({ ...input, clientMutationId: "not-a-uuid" })).rejects.toThrow();
  expect(mocks.createMovement).toHaveBeenCalledTimes(1);
});

it("defaults the canonical source to web and preserves rule decision fields", async () => {
  const handlers = movementHandlers({} as never, "authenticated-user");
  const command = { ...input, origin: undefined, confirmedRuleId: id, confirmedRuleVersion: "2026-10-19T15:00:00.000Z" };
  await handlers.movementCreate(command);
  expect(mocks.createMovement.mock.calls[0]?.[2]).toEqual(command);
  expect(mocks.createMovement.mock.calls[0]?.[3]).toEqual({ source: "web" });
});
