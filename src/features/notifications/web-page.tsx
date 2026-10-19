"use client";
import React from "react";
import { api } from "@/trpc/react";
import { webFeatures } from "@/features/shared/client";
import { NotificationReviewPage } from "./page";
export function NotificacionesPage({ ownerUserId }: { ownerUserId?: string }) {
  const overview = api.overview.get.useQuery();
  const create = api.movement.create.useMutation();
  return (
    <NotificationReviewPage
      overview={overview}
      create={create}
      client={webFeatures}
      ownerUserId={ownerUserId}
    />
  );
}
