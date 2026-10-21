import React from "react";
import { Button } from "@/components/ui/button";

/** Consistent feedback without replacing the feature's own retry or data logic. */
export function QueryState({ loading, error, empty, emptyText, onRetry }: { loading?: boolean; error?: string | null; empty?: boolean; emptyText?: string; onRetry?: () => void }) {
  if (loading) return <p role="status" className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Cargando información…</p>;
  if (error) return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-card p-4"><p className="text-sm text-destructive">{error}</p>{onRetry && <Button type="button" variant="outline" onClick={onRetry}>Reintentar</Button>}</div>;
  if (empty) return <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{emptyText ?? "Todavía no hay información para mostrar."}</p>;
  return null;
}
