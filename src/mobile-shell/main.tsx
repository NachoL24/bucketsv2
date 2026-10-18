import "../app/globals.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { Toaster } from "sonner";
import { MobileShell } from "./shell";

const rootElement = document.getElementById("root");
if (rootElement) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <MobileShell />
      <Toaster richColors />
    </React.StrictMode>,
  );
}
