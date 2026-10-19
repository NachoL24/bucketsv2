"use client";

import { useCallback, useEffect, useRef } from "react";

import { api } from "@/trpc/react";
import { IndexedDbOutboxRepository } from "@/lib/offline/outbox";
import { isCapacitorClient } from "@/lib/offline/submit";
import { syncOutbox } from "@/lib/offline/sync";

export function OfflineSyncRuntime({ ownerUserId }: { ownerUserId: string | null }) {
  const create = api.movement.create.useMutation();
  const currentOwner = useRef(ownerUserId);
  currentOwner.current = ownerUserId;
  const syncGeneration = useRef(0);
  const sync = useCallback(async () => {
    if (!isCapacitorClient() || !ownerUserId?.trim()) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    const generation = ++syncGeneration.current;
    const outbox = new IndexedDbOutboxRepository();
    await syncOutbox(outbox, async (entry) => {
      if (syncGeneration.current !== generation || currentOwner.current !== ownerUserId) {
        throw new Error("The authenticated session changed before offline sync completed.");
      }
      await create.mutateAsync(entry.payload as Parameters<typeof create.mutateAsync>[0]);
    }, ownerUserId);
  }, [create, ownerUserId]);

  useEffect(() => {
    if (!isCapacitorClient()) return;

    const onOnline = () => void sync().catch(() => undefined);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void sync().catch(() => undefined);
    };

    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibilityChange);
    void sync().catch(() => undefined);

    return () => {
      syncGeneration.current += 1;
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [sync]);

  return null;
}
