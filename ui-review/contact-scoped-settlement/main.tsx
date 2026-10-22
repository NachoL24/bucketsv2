import React from "react";
import { createRoot } from "react-dom/client";
import "../../src/app/globals.css";
import { ContactsWorkspace } from "../../src/features/contacts/page";
import { createFeatureClient } from "../../src/features/shared/client";
const fixture = JSON.parse(sessionStorage.getItem("synthetic-contact-fixture") ?? "null");
if (location.hostname !== "127.0.0.1" || !fixture) throw new Error("Local synthetic fixture required");
const client = createFeatureClient(async () => ({ baseUrl: "", accessToken: fixture.accessToken }));
createRoot(document.getElementById("root")!).render(<main className="mx-auto max-w-3xl p-4"><ContactsWorkspace client={client} /></main>);
