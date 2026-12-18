/**
 * @vitest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AppNavigation } from "./app-navigation";

function renderNavigation(pathname = "/cuentas", noticeCount = 0) {
  const navigate = vi.fn();
  const signOut = vi.fn();
  render(
    <AppNavigation
      pathname={pathname}
      noticeCount={noticeCount}
      onSignOut={signOut}
      renderLink={({ href, children, className, onClick, ...props }) => (
        <a
          href={href}
          className={className}
          onClick={(event) => {
            event.preventDefault();
            navigate(href);
            onClick?.();
          }}
          {...props}
        >
          {children}
        </a>
      )}
    />,
  );
  return { navigate, signOut };
}

function renderNavigationWithFilter(itemFilter: (item: { href: string; label: string; group: string }) => boolean) {
  render(
    <AppNavigation
      pathname="/"
      onSignOut={() => undefined}
      itemFilter={itemFilter}
      renderLink={({ href, children, className, onClick, ...props }) => (
        <a href={href} className={className} onClick={onClick} {...props}>{children}</a>
      )}
    />,
  );
}

describe("AppNavigation shared presentation", () => {
  it("marks the current route without owning a router", () => {
    renderNavigation("/cuentas/123");

    const mobileNavigation = within(
      screen.getByRole("navigation", { name: "Navegación principal" }),
    );
    expect(mobileNavigation.getByRole("link", { name: "Cuentas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("keeps the four primary destinations and exposes registration outside More", () => {
    renderNavigation("/movimientos/nuevo");
    const nav = within(screen.getByRole("navigation", { name: "Navegación principal" }));
    expect(nav.getAllByRole("link").map(link => link.textContent)).toEqual(["Inicio", "Sobres", "Cuentas", "Historial"]);
    const register = screen.getByRole("link", { name: "Registrar movimiento" });
    expect(register).toHaveAttribute("href", "/movimientos/nuevo");
    fireEvent.click(nav.getByRole("button", { name: "Más" }));
    const more = within(screen.getByRole("region", { name: "Más opciones" }));
    expect(more.queryByRole("link", { name: "Registrar movimiento" })).not.toBeInTheDocument();
    expect(within(more.getByRole("group", { name: "Compartidos" })).getByRole("link", { name: "Cuenta corriente" })).toHaveAttribute("href", "/cuenta-corriente");
    expect(register).toHaveAttribute("aria-current", "page");
  });

  it("delegates selected destinations and sign-out to injected callbacks", () => {
    const { navigate, signOut } = renderNavigation();
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Navegación principal" })).getByRole(
        "button",
        { name: /más/i },
      ),
    );
    fireEvent.click(
      within(screen.getByRole("region", { name: "Más opciones" })).getByRole("button", {
        name: "Salir",
      }),
    );
    expect(signOut).toHaveBeenCalledOnce();

    fireEvent.click(
      within(screen.getByRole("region", { name: "Más opciones" })).getByRole("link", {
        name: "Reportes",
      }),
    );
    expect(navigate).toHaveBeenCalledWith("/reportes");
  });

  it("exposes notice counts through an accessible label and badge", () => {
    renderNavigation("/", 3);

    const noticeLinks = screen.getAllByRole("link", { name: "Avisos, 3 sin leer" });
    expect(noticeLinks.length).toBeGreaterThan(0);
    noticeLinks.forEach((link) => expect(link).toHaveAttribute("href", "/notificaciones"));
    expect(screen.getAllByText("Avisos (3)").length).toBeGreaterThan(0);
  });

  it("filters navigation by explicit href, label, and group metadata", () => {
    const seen: Array<{ href: string; label: string; group: string }> = [];
    renderNavigationWithFilter((item) => {
      seen.push(item);
      return item.label !== "Vincular Google" && item.label !== "Conexiones";
    });
    fireEvent.click(screen.getByRole("button", { name: /más/i }));
    const moreMenu = within(screen.getByRole("region", { name: "Más opciones" }));

    expect(moreMenu.getByRole("link", { name: "Recurrentes" })).toBeInTheDocument();
    expect(moreMenu.getByRole("link", { name: "Recuperos" })).toBeInTheDocument();
    expect(moreMenu.queryByRole("link", { name: "Vincular Google" })).not.toBeInTheDocument();
    expect(seen).toContainEqual({ href: "/movimientos/nuevo", label: "Registrar movimiento", group: "action" });
    expect(seen).toContainEqual({ href: "/movimientos", label: "Recuperos", group: "more" });
    expect(seen).toContainEqual({ href: "/notificaciones", label: "Avisos", group: "notice" });
  });
});
