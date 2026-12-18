import React from "react";
import { FeatureLink } from "@/features/shared/link";
import { contextualHistoryHref } from "./filters";

export function ContextHistoryLink({ kind, id }: { kind: "account" | "bucket"; id: string }) {
  return <FeatureLink href={contextualHistoryHref(kind, id)}
    className="flex min-h-11 w-fit items-center text-sm font-medium text-primary underline underline-offset-2">
    Buscar y exportar movimientos
  </FeatureLink>;
}
