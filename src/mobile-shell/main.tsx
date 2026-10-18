import "../app/globals.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { MobileShell } from "./shell";

const rootElement = document.getElementById("root");
if (rootElement) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <MobileShell />
    </React.StrictMode>
  );
}
