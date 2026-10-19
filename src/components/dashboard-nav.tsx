"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";

import { AppNavigation } from "@/features/shell/app-navigation";

export function DashboardNav() {
  const pathname = usePathname();

  return (
    <AppNavigation
      pathname={pathname}
      renderLink={(props) => (
        <Link
          href={props.href}
          className={props.className}
          aria-current={props["aria-current"]}
          aria-label={props["aria-label"]}
          onClick={props.onClick}
        >
          {props.children}
        </Link>
      )}
      onSignOut={() => void signOut({ callbackUrl: "/login" })}
    />
  );
}
