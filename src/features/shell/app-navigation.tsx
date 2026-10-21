import { Fragment, useState, type ReactNode } from "react";
import {
  Bell,
  BookOpen,
  CalendarClock,
  ChartNoAxesCombined,
  CircleDollarSign,
  CreditCard,
  FolderKanban,
  House,
  Landmark,
  LogOut,
  MoreHorizontal,
  Repeat2,
  Settings2,
  Users,
  WalletCards,
} from "lucide-react";

type LinkProps = {
  href: string;
  label: string;
  group: "primary" | "more" | "notice";
  children: ReactNode;
  className: string;
  onClick?: () => void;
  "aria-current"?: "page";
  "aria-label"?: string;
};

export type NavigationItem = Pick<LinkProps, "href" | "label" | "group">;

export type AppNavigationProps = {
  pathname: string;
  renderLink: (props: LinkProps) => ReactNode;
  onSignOut: () => void;
  noticeCount?: number;
  itemFilter?: (item: NavigationItem) => boolean;
};

const primaryItems = [
  { href: "/", label: "Resumen", icon: House },
  { href: "/cuentas", label: "Cuentas", icon: WalletCards },
  { href: "/movimientos", label: "Registrar", icon: CircleDollarSign },
  { href: "/buckets", label: "Buckets", icon: FolderKanban },
];

const moreItems = [
  { href: "/historial", label: "Historial", icon: BookOpen },
  { href: "/contactos", label: "Contactos", icon: Users },
  { href: "/cuenta-corriente", label: "Cuenta corriente", icon: Landmark },
  { href: "/movimientos", label: "Recuperos", icon: CircleDollarSign },
  { href: "/recurrentes", label: "Recurrentes", icon: Repeat2 },
  { href: "/cuotas", label: "Cuotas", icon: CreditCard },
  { href: "/reglas", label: "Reglas", icon: Settings2 },
  { href: "/reportes", label: "Reportes", icon: ChartNoAxesCombined },
  { href: "/google-link", label: "Vincular Google", icon: CalendarClock },
  { href: "/oauth/connections", label: "Conexiones", icon: CalendarClock },
];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function AppNavigation({
  pathname,
  renderLink,
  onSignOut,
  noticeCount = 0,
  itemFilter,
}: AppNavigationProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const visiblePrimaryItems = primaryItems.filter((item) =>
    itemFilter?.({ href: item.href, label: item.label, group: "primary" }) ?? true,
  );
  const visibleMoreItems = moreItems.filter((item) =>
    itemFilter?.({ href: item.href, label: item.label, group: "more" }) ?? true,
  );
  const showNotice = itemFilter?.({ href: "/notificaciones", label: "Avisos", group: "notice" }) ?? true;
  const moreIsActive =
    visibleMoreItems.some(
      ({ href }) => href !== "/movimientos" && isActive(pathname, href),
    ) || (showNotice && isActive(pathname, "/notificaciones"));
  const itemClass = (href: string, mobile = false, emphasized = false) => {
    const selected = isActive(pathname, href);
    const appearance = mobile && emphasized
      ? `bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 ${selected ? "ring-1 ring-inset ring-primary-foreground/30" : ""}`
      : selected
        ? "bg-primary/10 text-primary"
        : "text-muted-foreground hover:bg-muted hover:text-foreground";

    return [
      "flex min-h-11 items-center rounded-xl font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      mobile
        ? "min-w-0 flex-1 flex-col justify-center gap-1 px-1 text-[10px]"
        : "w-full justify-start gap-3 px-3 py-2.5 text-sm",
      appearance,
    ].join(" ");
  };

  const link = (href: string, label: string, Icon: typeof House, group: NavigationItem["group"], mobile = false) =>
    renderLink({
      href,
      label,
      group,
      className: itemClass(href, mobile, mobile && label === "Registrar"),
      onClick: () => setMoreOpen(false),
      "aria-current": isActive(pathname, href) ? "page" : undefined,
      children: (
        <>
          <Icon aria-hidden="true" className={mobile ? "size-5" : "size-4"} />
          <span>{label}</span>
        </>
      ),
    });

  return (
    <>
      <aside className="app-bottom-nav fixed inset-x-0 bottom-0 z-50 border-t bg-sidebar shadow-sm md:inset-y-0 md:right-auto md:flex md:w-64 md:flex-col md:border-b-0 md:border-r">
        <div className="hidden h-16 items-center gap-3 border-b px-5 md:flex">
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <WalletCards aria-hidden="true" className="size-5" />
          </div>
          <div>
            <p className="font-semibold tracking-tight">Buckets</p>
            <p className="text-xs text-muted-foreground">Tus finanzas, claras</p>
          </div>
        </div>

        <nav
          aria-label="Navegación principal"
          className="flex justify-around gap-1 px-2 py-1.5 md:flex-1 md:flex-col md:justify-start md:overflow-y-auto md:px-3 md:py-5"
        >
          <div className="hidden space-y-1 md:block">
            <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Principal
            </p>
            {visiblePrimaryItems.map(({ href, label, icon }) =>
              <Fragment key={href}>{link(href, label, icon, "primary")}</Fragment>,
            )}
          </div>

          <div className="hidden space-y-1 border-t pt-4 md:mt-5 md:block">
            <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Herramientas
            </p>
            {visibleMoreItems.map(({ href, label, icon }) =>
              <Fragment key={`${href}-${label}`}>{link(href, label, icon, "more")}</Fragment>,
            )}
            {showNotice && renderLink({
              href: "/notificaciones",
              label: "Avisos",
              group: "notice",
              className: `${itemClass("/notificaciones")} relative`,
              onClick: () => setMoreOpen(false),
              "aria-current": isActive(pathname, "/notificaciones")
                ? "page"
                : undefined,
              "aria-label": noticeCount > 0 ? `Avisos, ${noticeCount} sin leer` : "Avisos",
              children: (
                <>
                  <Bell aria-hidden="true" className="size-4" />
                  <span>Avisos</span>
                  {noticeCount > 0 && (
                    <span className="ml-auto min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-center text-[10px] text-primary-foreground">
                      {noticeCount > 99 ? "99+" : noticeCount}
                    </span>
                  )}
                </>
              ),
            })}
          </div>
        </nav>

        <div className="hidden border-t p-3 md:block">
          <button
            type="button"
            className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onSignOut}
          >
            <LogOut aria-hidden="true" className="size-4" />
            Salir
          </button>
        </div>

        <nav aria-label="Navegación móvil" className="flex md:hidden">
          {visiblePrimaryItems.map(({ href, label, icon }) =>
            <Fragment key={href}>{link(href, label, icon, "primary", true)}</Fragment>,
          )}
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls="mobile-more-menu"
            className={`flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${moreIsActive || moreOpen ? "text-primary" : "text-muted-foreground"}`}
            onClick={() => setMoreOpen((open) => !open)}
          >
            <MoreHorizontal aria-hidden="true" className="size-5" />
            <span>Más</span>
          </button>
        </nav>
      </aside>

      {moreOpen && (
        <section
          id="mobile-more-menu"
          aria-label="Más opciones"
          className="fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-[60] max-h-[min(70vh,32rem)] overflow-y-auto rounded-2xl border bg-popover p-2 shadow-xl md:hidden"
        >
          <div className="grid grid-cols-2 gap-1">
            {visibleMoreItems.map(({ href, label, icon }) =>
              <Fragment key={`${href}-${label}`}>{link(href, label, icon, "more")}</Fragment>,
            )}
            {showNotice && renderLink({
              href: "/notificaciones",
              label: "Avisos",
              group: "notice",
              className: itemClass("/notificaciones"),
              onClick: () => setMoreOpen(false),
              "aria-current": isActive(pathname, "/notificaciones")
                ? "page"
                : undefined,
              "aria-label": noticeCount > 0 ? `Avisos, ${noticeCount} sin leer` : "Avisos",
              children: (
                <>
                  <Bell aria-hidden="true" className="size-4" />
                  <span>Avisos</span>
                  {noticeCount > 0 && (
                    <span className="min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-center text-[10px] text-primary-foreground">
                      {noticeCount > 99 ? "99+" : noticeCount}
                    </span>
                  )}
                </>
              ),
            })}
            <button
              type="button"
              className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={onSignOut}
            >
              <LogOut aria-hidden="true" className="size-4" />
              Salir
            </button>
          </div>
        </section>
      )}

      <header className="app-header fixed right-0 top-0 z-40 hidden h-16 items-center justify-end border-b bg-background px-6 md:flex">
        {showNotice && renderLink({
          href: "/notificaciones",
          label: "Avisos",
          group: "notice",
          className:
            "relative flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground",
          onClick: () => setMoreOpen(false),
          "aria-current": isActive(pathname, "/notificaciones")
            ? "page"
            : undefined,
          "aria-label": noticeCount > 0 ? `Avisos, ${noticeCount} sin leer` : "Avisos",
          children: (
            <>
              <Bell aria-hidden="true" className="size-4" />
              <span>Avisos</span>
              {noticeCount > 0 && (
                <span className="min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-center text-[10px] text-primary-foreground">
                  {noticeCount > 99 ? "99+" : noticeCount}
                </span>
              )}
            </>
          ),
        })}
      </header>
    </>
  );
}
