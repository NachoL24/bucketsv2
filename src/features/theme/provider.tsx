"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ThemeProvider as NextThemeProvider, useTheme } from "next-themes";
import { SunMoon } from "lucide-react";

export const THEME_STORAGE_KEY = "buckets-theme";

/** One device preference for both entrypoints, including offline and sign-in. */
export function AppearanceProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemeProvider attribute="class" storageKey={THEME_STORAGE_KEY} defaultTheme="dark" enableSystem disableTransitionOnChange>
      {children}
      <ThemeControl />
    </NextThemeProvider>
  );
}

export function ThemeControl() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <label className="theme-control" htmlFor="appearance-theme">
      <SunMoon aria-hidden="true" className="size-4" />
      <span className="sr-only">Tema</span>
      <select id="appearance-theme" aria-label="Tema" value={mounted ? theme : "dark"} disabled={!mounted} onChange={(event) => setTheme(event.target.value)}>
        <option value="system">Sistema</option>
        <option value="light">Claro</option>
        <option value="dark">Oscuro</option>
      </select>
    </label>
  );
}
