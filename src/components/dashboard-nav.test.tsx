/**
 * @vitest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/buckets" }));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("@/components/ui/button", async () => {
  const React = await import("react");
  return { Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => React.createElement("button", props) };
});

import { DashboardNav } from "./dashboard-nav";

describe("DashboardNav responsive navigation", () => {
  it("shows the five primary destinations in the mobile navigation", () => {
    render(<DashboardNav />);
    const mobileNavigation = within(
      screen.getByRole("navigation", { name: "Navegación principal" }),
    );

    for (const label of ["Inicio", "Cuentas", "Sobres", "Historial"]) {
      expect(mobileNavigation.getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(mobileNavigation.getByRole("button", { name: /más/i })).toBeInTheDocument();
  });

  it("keeps the real financial and account destinations reachable from Más", () => {
    render(<DashboardNav />);
    fireEvent.click(screen.getByRole("button", { name: /más/i }));

    expect(screen.getByRole("link", { name: "Registrar movimiento" })).toHaveAttribute("href", "/movimientos/nuevo");
    const moreMenu = within(screen.getByLabelText("Más opciones"));
    for (const [label, href] of [
      ["Contactos", "/contactos"],
      ["Cuenta corriente", "/cuenta-corriente"],
      ["Recuperos", "/movimientos"],
      ["Recurrentes", "/recurrentes"],
      ["Cuotas", "/cuotas"],
      ["Reglas", "/reglas"],
      ["Reportes", "/reportes"],

      ["Vincular Google", "/google-link"],
      ["Conexiones", "/oauth/connections"],
    ]) {
      expect(moreMenu.getByRole("link", { name: label })).toHaveAttribute("href", href);
    }
  });

  it("keeps Contactos available in the desktop navigation", () => {
    render(<DashboardNav />);
    fireEvent.click(screen.getByRole("button", {name: "Más"}));
    const contacts = within(screen.getByRole("region", {name: "Más opciones"})).getByRole("link", {name: "Contactos"});
    expect(contacts).toHaveAttribute("href", "/contactos");
  });
});
