"use client";

import { useCallback, useEffect } from "react";

import { api } from "@/trpc/react";
import { IndexedDbOutboxRepository } from "@/lib/offline/outbox";
import { isCapacitorClient } from "@/lib/offline/submit";
import { syncOutbox } from "@/lib/offline/sync";

export function OfflineSyncRuntime() {
  const create = api.movement.create.useMutation();
  const sync = useCallback(async () => {
    if (!isCapacitorClient()) return;
    const outbox = new IndexedDbOutboxRepository();
    await syncOutbox(outbox, async (entry) => {
      await create.mutateAsync(entry.payload as Parameters<typeof create.mutateAsync>[0]);
    });
  }, [create]);

  useEffect(() => {
    if (!isCapacitorClient()) return;

    const onOnline = () => void sync();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void sync();
    };

    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibilityChange);
    void sync();

    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [sync]);

  return null;
}
