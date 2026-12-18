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
  Plus,
  Repeat2,
  Settings2,
  Users,
  WalletCards,
  ShoppingBag,
} from "lucide-react";

type LinkProps = {
  href: string;
  label: string;
  group: "primary" | "more" | "notice" | "action";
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
  { href: "/", label: "Inicio", icon: House },
  { href: "/buckets", label: "Sobres", icon: ShoppingBag },
  { href: "/cuentas", label: "Cuentas", icon: WalletCards },
  { href: "/historial", label: "Historial", icon: BookOpen },
];

const moreGroups = [
  { label: "Compartidos", items: [
    { href: "/cuenta-corriente", label: "Cuenta corriente", icon: Landmark },
    { href: "/movimientos", label: "Recuperos", icon: CircleDollarSign },
    { href: "/contactos", label: "Contactos", icon: Users },
  ] },
  { label: "Análisis", items: [
    { href: "/reportes", label: "Reportes", icon: ChartNoAxesCombined },
    { href: "/patrimonio", label: "Patrimonio", icon: Landmark },
  ] },
  { label: "Planificación", items: [
    { href: "/recurrentes", label: "Recurrentes", icon: Repeat2 },
    { href: "/cuotas", label: "Cuotas", icon: CreditCard },
    { href: "/presupuesto/cierre", label: "Cierre de mes", icon: CalendarClock },
  ] },
  { label: "Preferencias", items: [
    { href: "/reglas", label: "Reglas", icon: Settings2 },
    { href: "/google-link", label: "Vincular Google", icon: CalendarClock },
    { href: "/oauth/connections", label: "Conexiones", icon: CalendarClock },
  ] },
];

const registerPath = "/movimientos/nuevo";

function isActive(pathname: string, href: string) {
  if (href === "/cuentas" && (pathname === "/accounts" || pathname.startsWith("/accounts/"))) return true;
  if (href === "/movimientos" && pathname === "/recuperos") return true;
  if (href === "/" || href === "/movimientos") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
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
  const visibleGroups = moreGroups.map((group) => ({
    ...group,
    items: group.items.filter(({ href, label }) => itemFilter?.({ href, label, group: "more" }) ?? true),
  })).filter((group) => group.items.length > 0);
  const showRegister = itemFilter?.({ href: registerPath, label: "Registrar movimiento", group: "action" }) ?? true;
  const showNotice = itemFilter?.({ href: "/notificaciones", label: "Avisos", group: "notice" }) ?? true;
  const moreIsActive =
    visibleGroups.some(({ items }) => items.some(({ href }) => isActive(pathname, href))) || (showNotice && isActive(pathname, "/notificaciones"));
  const link = ({ href, label, icon: Icon }: typeof primaryItems[number], group: NavigationItem["group"]) => renderLink({
    href, label, group, className: `a-nav-item ${isActive(pathname, href) ? "selected" : ""}`,
    "aria-current": isActive(pathname, href) ? "page" : undefined,
    onClick: () => setMoreOpen(false),
    children: <><Icon aria-hidden="true" /><span>{label}</span></>,
  });
  return (
    <>
      <aside className="a-sidebar app-bottom-nav">
        <div className="a-product-brand">Buckets<span aria-hidden="true">.</span></div>
        <nav aria-label="Navegación principal" className="a-navigation">
          {visiblePrimaryItems.map((item) => <Fragment key={item.href}>{link(item, "primary")}</Fragment>)}
          <button ref={moreTrigger} type="button" className={`a-nav-item ${moreOpen || moreIsActive ? "selected" : ""}`} aria-expanded={moreOpen} aria-controls="app-more-menu" onClick={() => setMoreOpen((open) => !open)}><MoreHorizontal aria-hidden="true" /><span>Más</span></button>
        </nav>
        <p className="a-sidebar-foot">Un lugar para cada peso.<br /><span>Y espacio para lo que viene.</span></p>
      </aside>
      {moreOpen && <section onKeyDown={(event) => { if (event.key === "Escape") { setMoreOpen(false); moreTrigger.current?.focus(); } }} id="app-more-menu" aria-label="Más opciones" className="a-more-menu">
        {visibleGroups.map(({ label, items }) => <div className="a-more-group" key={label} role="group" aria-label={label}>
          <h2>{label}</h2>
          {items.map((item) => <Fragment key={item.href}>{link(item, "more")}</Fragment>)}
        </div>)}
        <button className="a-nav-item a-more-signout" type="button" onClick={onSignOut}><LogOut aria-hidden="true" />Salir</button>
      </section>}
      <header className="a-toolbar app-header">
        <div className="a-toolbar-brand">Buckets<span aria-hidden="true">.</span></div>
        <div className="a-toolbar-actions">{tools}{showRegister && renderLink({
          href: registerPath,
          label: "Registrar movimiento",
          group: "action",
          className: `a-register-link${moreOpen ? " a-register-obscured" : ""}`,
          "aria-label": "Registrar movimiento",
          "aria-current": isActive(pathname, registerPath) ? "page" : undefined,
          onClick: () => setMoreOpen(false),
          children: <><Plus aria-hidden="true" /><span>Registrar movimiento</span></>,
        })}{showNotice && renderLink({ href: "/notificaciones", label: "Avisos", group: "notice", className: "a-notice-link", "aria-label": noticeCount ? `Avisos, ${noticeCount} sin leer` : "Avisos", children: <><Bell aria-hidden="true" /><span>Avisos{noticeCount > 0 ? ` (${noticeCount > 99 ? "99+" : noticeCount})` : ""}</span></> })}</div>
      </header>
    </>
  );
}
