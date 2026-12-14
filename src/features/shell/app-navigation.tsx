import { Fragment, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  BookOpen,
  CalendarClock,
  ChartNoAxesCombined,
  CircleDollarSign,
  CreditCard,
  House,
  Landmark,
  LogOut,
  MoreHorizontal,
  Repeat2,
  Settings2,
  Users,
  WalletCards,
  ShoppingBag,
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
  tools?: ReactNode;
};

const primaryItems = [
  { href: "/", label: "Resumen", icon: House },
  { href: "/cuentas", label: "Cuentas", icon: WalletCards },
  { href: "/buckets", label: "Sobres", icon: ShoppingBag },
  { href: "/historial", label: "Historial", icon: BookOpen },
];

const moreItems = [
  { href: "/movimientos", label: "Registrar movimiento", icon: CircleDollarSign },
  { href: "/contactos", label: "Contactos", icon: Users },
  { href: "/cuenta-corriente", label: "Cuenta corriente", icon: Landmark },
  { href: "/movimientos", label: "Recuperos", icon: CircleDollarSign },
  { href: "/recurrentes", label: "Recurrentes", icon: Repeat2 },
  { href: "/cuotas", label: "Cuotas", icon: CreditCard },
  { href: "/reglas", label: "Reglas", icon: Settings2 },
  { href: "/reportes", label: "Reportes", icon: ChartNoAxesCombined },
  { href: "/patrimonio", label: "Patrimonio", icon: Landmark },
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
  tools,
}: AppNavigationProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTrigger = useRef<HTMLButtonElement>(null);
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
  const link = ({ href, label, icon: Icon }: typeof primaryItems[number], group: NavigationItem["group"]) => renderLink({
    href, label, group, className: `a-nav-item ${isActive(pathname, href) ? "selected" : ""}`,
    "aria-current": isActive(pathname, href) ? "page" : undefined,
    onClick: () => setMoreOpen(false),
    children: <><Icon aria-hidden="true" /><span>{label}</span></>,
  });
  return (
    <>
      <aside className="a-sidebar app-bottom-nav">
        <div className="a-product-brand"><ShoppingBag aria-hidden="true" />Buckets</div>
        <nav aria-label="Navegación principal" className="a-navigation">
          {visiblePrimaryItems.map((item) => <Fragment key={item.href}>{link(item, "primary")}</Fragment>)}
          <button ref={moreTrigger} type="button" className={`a-nav-item ${moreOpen || moreIsActive ? "selected" : ""}`} aria-expanded={moreOpen} aria-controls="app-more-menu" onClick={() => setMoreOpen((open) => !open)}><MoreHorizontal aria-hidden="true" /><span>Más</span></button>
        </nav>
        <p className="a-sidebar-foot">Un lugar para cada peso.<br /><span>Y espacio para lo que viene.</span></p>
      </aside>
      {moreOpen && <section onKeyDown={(event) => { if (event.key === "Escape") { setMoreOpen(false); moreTrigger.current?.focus(); } }} id="app-more-menu" aria-label="Más opciones" className="a-more-menu">
        {visibleMoreItems.map((item) => <Fragment key={`${item.href}-${item.label}`}>{link(item, "more")}</Fragment>)}
        <button className="a-nav-item" type="button" onClick={onSignOut}><LogOut aria-hidden="true" />Salir</button>
      </section>}
      <header className="a-toolbar app-header">
        <div className="a-toolbar-brand"><ShoppingBag aria-hidden="true" />Buckets</div>
        <div className="a-toolbar-actions">{tools}{showNotice && renderLink({ href: "/notificaciones", label: "Avisos", group: "notice", className: "a-notice-link", "aria-label": noticeCount ? `Avisos, ${noticeCount} sin leer` : "Avisos", children: <><Bell aria-hidden="true" /><span>Avisos{noticeCount > 0 ? ` (${noticeCount > 99 ? "99+" : noticeCount})` : ""}</span></> })}</div>
      </header>
    </>
  );
}
