import "../app/globals.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { AppearanceProvider } from "@/features/theme/provider";
import { MobileShell } from "./shell";

const rootElement = document.getElementById("root");
if (rootElement) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <AppearanceProvider>
      <MobileShell />
      <Toaster richColors />
      </AppearanceProvider>
    </React.StrictMode>,
  );
}
