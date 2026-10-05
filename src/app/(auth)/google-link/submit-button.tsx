"use client";
import { useFormStatus } from "react-dom";
export function SubmitButton({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <button className="w-full rounded border px-3 py-2 disabled:opacity-50" type="submit" disabled={pending}>{pending ? "Procesando…" : children}</button>;
}
