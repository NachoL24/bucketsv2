import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/app/globals.css";
import { SharedMovementForm } from "../../src/features/movements/shared-form";
import { createFeatureClient } from "../../src/features/shared/client";
import { createMovementFeatureClient } from "../../src/features/movements/transport";
import type { MovementOptions } from "../../src/features/movements/command";
const fixture = JSON.parse(sessionStorage.getItem("synthetic-card-payment") ?? "null");
if (location.hostname !== "127.0.0.1" || !fixture) throw new Error("Local synthetic fixture required");
const client = createFeatureClient(async () => ({ baseUrl: "", accessToken: fixture.accessToken }));
const movements = createMovementFeatureClient(client);
function Harness() {
  const [options, setOptions] = useState<MovementOptions | null>(null);
  const refresh = () => { void movements.options().then(setOptions); };
  useEffect(refresh, []);
  return <main className="p-4"><SharedMovementForm ownerId={fixture.userId} options={options} optionsStatus={options ? "ready" : "loading"} onRefresh={refresh} paymentClient={client} transport={{ create: async command => { await movements.create(command); }, previewRules: movements.previewRules }} initialType="credit_payment" origin="mobile" /></main>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
