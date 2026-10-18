/** @vitest-environment jsdom */
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useFeatureQuery } from "./query";
import type { FeatureClient } from "./client";
it("hides another context's data immediately and ignores out-of-order results", async () => {
  const resolvers: ((value: unknown) => void)[] = [];
  const client = { contactsWorkspace: vi.fn(() => new Promise((resolve) => resolvers.push(resolve))) } as unknown as FeatureClient;
  const view = renderHook(({ contactId }) => useFeatureQuery(client, "contactsWorkspace", { contactId }), { initialProps: { contactId: "a" } });
  await act(async () => resolvers[0]({ marker: "a" }));
  expect(view.result.current.data).toEqual({ marker: "a" });
  view.rerender({ contactId: "b" }); expect(view.result.current.data).toBeNull();
  view.rerender({ contactId: "c" });
  await act(async () => resolvers[2]({ marker: "c" }));
  await act(async () => resolvers[1]({ marker: "b" }));
  expect(view.result.current.data).toEqual({ marker: "c" });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
});
