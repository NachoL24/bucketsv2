import { afterEach, expect, it, vi } from "vitest";
import { createFeatureClient, FeatureRequestError } from "./client";
afterEach(() => vi.restoreAllMocks());
it("rotates a native token once after 401 without changing the command or retrying domain errors", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      new Response('{"error":"Sesión inválida"}', { status: 401 }),
    )
    .mockResolvedValueOnce(new Response('{"data":{"id":"saved"}}'));
  const connection = vi.fn(async (rotate?: boolean) => ({
    baseUrl: "https://api.test",
    accessToken: rotate ? "rotated" : "stored",
  }));
  const client = createFeatureClient(connection);
  const command = { clientMutationId: "stable-request", type: "expense" };
  expect(await client.notificationConfirm(command)).toEqual({ id: "saved" });
  expect(connection.mock.calls).toEqual([[false], [true]]);
  expect(fetch.mock.calls[0][1]?.body).toBe(fetch.mock.calls[1][1]?.body);
  expect(fetch.mock.calls[1][1]?.headers).toHaveProperty(
    "Authorization",
    "Bearer rotated",
  );
  fetch.mockResolvedValueOnce(
    new Response('{"error":"Regla pendiente de revisión"}', { status: 400 }),
  );
  await expect(client.notificationConfirm(command)).rejects.toThrow(
    "Regla pendiente de revisión",
  );
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("preserves a definite conflict without retrying the command", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response('{"error":"La reserva cambió. Revisá nuevamente."}', { status: 409 }),
  );
  const request = createFeatureClient().notificationConfirm({ clientMutationId: "same-request" });
  await expect(request).rejects.toBeInstanceOf(FeatureRequestError);
  await expect(request).rejects.toMatchObject({ status: 409, message: "La reserva cambió. Revisá nuevamente." });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("does not label a lost response as a definite domain rejection", async () => {
  const failure = new TypeError("Network response lost");
  vi.spyOn(globalThis, "fetch").mockRejectedValue(failure);
  await expect(createFeatureClient().notificationConfirm({})).rejects.toBe(failure);
});
