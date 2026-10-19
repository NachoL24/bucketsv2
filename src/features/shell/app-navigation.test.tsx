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

describe("AppNavigation shared presentation", () => {
  it("marks the current route without owning a router", () => {
    renderNavigation("/cuentas/123");

    const mobileNavigation = within(
      screen.getByRole("navigation", { name: "Navegación móvil" }),
    );
    expect(mobileNavigation.getByRole("link", { name: "Cuentas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("delegates selected destinations and sign-out to injected callbacks", () => {
    const { navigate, signOut } = renderNavigation();
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Navegación móvil" })).getByRole(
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
    expect(screen.getAllByText("3").length).toBeGreaterThan(0);
  });
});
