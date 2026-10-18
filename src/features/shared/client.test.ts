import { afterEach, expect, it, vi } from "vitest";
import { createFeatureClient } from "./client";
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
