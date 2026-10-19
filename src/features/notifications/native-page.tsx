"use client";
import React, { useEffect, useState } from "react";
import type { FeatureClient } from "@/features/shared/client";
import { useFeatureQuery } from "@/features/shared/query";
import { loadDashboardOverviewCache } from "@/lib/offline/dashboard-overview-adapter";
import { IndexedDbOverviewSnapshotRepository } from "@/lib/offline/overview-snapshot-repository";
import { NotificationReviewPage, type NotificationOverview } from "./page";
const repository = new IndexedDbOverviewSnapshotRepository();
export function NativeNotificationsPage({
  userId,
  client,
}: {
  userId: string;
  client: FeatureClient;
}) {
  const query = useFeatureQuery(client, "notificationContext");
  const [cached, setCached] = useState<{
    userId: string;
    data: NotificationOverview;
  }>();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    void loadDashboardOverviewCache({
      isAndroid: true,
      userId,
      repository,
    }).then((snapshot) => {
      if (active && snapshot)
        setCached({ userId, data: snapshot.data as NotificationOverview });
    });
    return () => {
      active = false;
    };
  }, [userId]);
  const data =
    query.data ?? (cached?.userId === userId ? cached.data : undefined);
  return (
    <>
      {query.error && (
        <p role="status">
          Sin conexión al servidor: podés revisar con el resumen guardado y
          confirmar al volver internet.
        </p>
      )}
      <NotificationReviewPage
        allowOfflineQueue={false}
        ownerUserId={userId}
        client={client}
        overview={{ data }}
        create={{
          isPending: pending,
          mutateAsync: async (input) => {
            setPending(true);
            try {
              return await client.notificationConfirm(input);
            } finally {
              setPending(false);
            }
          },
        }}
      />
    </>
  );
}
