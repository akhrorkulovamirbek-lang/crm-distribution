"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  Bell,
  CircleCheck,
  CreditCard,
  Home,
  Info,
  LogOut,
  Moon,
  Package,
  Plus,
  Settings,
  ShoppingCart,
  Scale,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { toggleTheme } from "@/lib/theme";
import { GlobalSearch } from "@/components/global-search";

interface Page {
  href: string;
  label: string;
  /** Shown when the user holds at least one of these; no list = shown to everyone. */
  anyOf?: string[];
}

interface Section {
  label: string;
  icon: LucideIcon;
  /** One page = a plain menu item. Several = the item opens the first one the user may see, and
   * the rest appear as tabs under the page title. */
  pages: Page[];
  atBottom?: boolean;
  showsPendingApprovals?: boolean;
}

/** The design's eight-item menu. Everything §48 lists is still here — the narrower sections just
 * hold their sibling screens as tabs instead of each taking a line of the menu. Hiding a page is
 * only a convenience: its API checks the permission itself. */
const SECTIONS: Section[] = [
  { label: "Обзор", icon: Home, pages: [{ href: "/dashboard", label: "Обзор" }] },
  { label: "Клиенты", icon: Users, pages: [{ href: "/clients", label: "Клиенты", anyOf: ["clients.view"] }] },
  {
    label: "Заказы",
    icon: ShoppingCart,
    pages: [
      { href: "/orders", label: "Заказы", anyOf: ["orders.view"] },
      // prices are management's call, so they live next to orders rather than in Склад
      { href: "/prices", label: "Цены", anyOf: ["products.price.edit"] },
    ],
  },
  {
    label: "Согласования",
    icon: CircleCheck,
    showsPendingApprovals: true,
    pages: [{ href: "/approvals", label: "Согласования", anyOf: ["approvals.view"] }],
  },
  {
    label: "Весовая",
    icon: Scale,
    pages: [{ href: "/weighing", label: "Весовая", anyOf: ["weighing.view"] }],
  },
  {
    label: "Склад",
    icon: Package,
    pages: [
      // остатки first: "сколько есть на складе?" is why most people open this section
      { href: "/warehouses", label: "Остатки", anyOf: ["warehouse.view"] },
      { href: "/products", label: "Товары", anyOf: ["products.view"] },
    ],
  },
  {
    label: "Долги и оплаты",
    icon: CreditCard,
    pages: [
      { href: "/debts", label: "Задолженность", anyOf: ["finance.debt.view"] },
      { href: "/payments", label: "Оплаты", anyOf: ["finance.debt.view"] },
      { href: "/suppliers", label: "Поставщики", anyOf: ["suppliers.view"] },
      { href: "/expenses", label: "Расходы", anyOf: ["suppliers.view"] },
      { href: "/bonuses", label: "Бонусы", anyOf: ["bonuses.view"] },
    ],
  },
  {
    label: "Отчёты",
    icon: BarChart3,
    pages: [
      {
        href: "/reports",
        label: "Отчёты",
        anyOf: ["orders.view", "finance.debt.view", "warehouse.view", "bonuses.view", "approvals.view"],
      },
    ],
  },
  {
    label: "Настройки",
    icon: Settings,
    atBottom: true,
    pages: [
      { href: "/users", label: "Пользователи", anyOf: ["system.users"] },
      { href: "/roles", label: "Роли и права", anyOf: ["system.roles"] },
      {
        href: "/import-export",
        label: "Импорт и экспорт",
        anyOf: [
          "clients.create",
          "products.create",
          "warehouse.import",
          "finance.debt.adjust",
          "finance.credit_limit.edit",
          "bonuses.accrue",
          "clients.export",
          "orders.export",
          "warehouse.export",
          "products.view",
          "finance.debt.view",
          "bonuses.view",
          "approvals.view",
          "system.audit",
        ],
      },
      { href: "/audit", label: "История действий", anyOf: ["system.audit"] },
    ],
  },
];

const isUnder = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

export interface AppHeaderProps {
  title: string;
  /** One muted line under the title: counts, the date, who and where. */
  subtitle?: string;
  /** The design's blue hint: one sentence on what this screen shows and what to press. */
  hint?: string;
  /** A "← back to the list" link above the title, for cards and forms. */
  back?: { href: string; label: string };
  /** Bump to make the bell's unread count refetch (the notifications page does). */
  refreshKey?: number;
}

/** The app shell every signed-in page renders: sidebar, top bar (search, theme, notifications,
 * "Новый заказ"), then the page's own title, hint and section tabs. */
export function AppHeader({ title, subtitle, hint, back, refreshKey = 0 }: AppHeaderProps) {
  const { user, accessToken, can, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const canSeeApprovals = can("approvals.view");

  useEffect(() => {
    if (!accessToken) return;
    api
      .getUnreadNotificationCount(accessToken)
      .then((res) => setUnreadCount(res.count))
      .catch(() => undefined);
  }, [accessToken, refreshKey]);

  useEffect(() => {
    if (!accessToken || !canSeeApprovals) return;
    api
      .listApprovals(accessToken, { filter: "to-approve" })
      .then((list) => setPendingApprovals(list.length))
      .catch(() => undefined);
  }, [accessToken, canSeeApprovals, pathname]);

  const sections = SECTIONS.map((section) => ({
    ...section,
    pages: section.pages.filter((page) => !page.anyOf || page.anyOf.some(can)),
  })).filter((section) => section.pages.length > 0);

  const currentSection = sections.find((section) => section.pages.some((page) => isUnder(pathname, page.href)));
  const tabs = currentSection && currentSection.pages.length > 1 ? currentSection.pages : [];

  const renderSection = (section: (typeof sections)[number]) => (
    <Link
      key={section.label}
      href={section.pages[0].href}
      className="app-nav-link"
      aria-current={section === currentSection ? "page" : undefined}
    >
      <section.icon size={19} strokeWidth={1.8} aria-hidden />
      {section.label}
      {section.showsPendingApprovals && pendingApprovals > 0 && (
        <span className="app-nav-count" aria-label={`Ждут решения: ${pendingApprovals}`}>
          {pendingApprovals}
        </span>
      )}
    </Link>
  );

  return (
    <>
      <aside className="app-sidebar">
        <div className="app-brand">
          <span className="app-logo" aria-hidden>
            D
          </span>
          <span>Distro CRM</span>
        </div>
        <nav className="app-nav" aria-label="Главное меню">
          {sections.filter((s) => !s.atBottom).map(renderSection)}
          <div className="app-spacer" />
          {sections.filter((s) => s.atBottom).map(renderSection)}
        </nav>
      </aside>

      <header className="app-topbar">
        <GlobalSearch />
        <span className="app-spacer" />
        <button type="button" className="btn ghost" onClick={toggleTheme}>
          <Moon size={18} aria-hidden />
          Тема
        </button>
        <Link href="/notifications" className="btn icon" aria-label={`Уведомления${unreadCount > 0 ? ` (${unreadCount})` : ""}`}>
          <Bell size={18} aria-hidden />
          {unreadCount > 0 && <span className="btn-dot">{unreadCount > 99 ? "99+" : unreadCount}</span>}
        </Link>
        {can("orders.create") && (
          <Link href="/orders/new" className="btn pri">
            <Plus size={18} aria-hidden />
            Новый заказ
          </Link>
        )}
        {user && (
          <span className="app-avatar" title={`${user.fullName}${user.role ? ` — ${user.role.name}` : ""}`}>
            {user.fullName.trim()[0]?.toUpperCase()}
          </span>
        )}
        <button
          type="button"
          className="btn ghost icon"
          onClick={() => logout().then(() => router.replace("/login"))}
          aria-label="Выйти"
          title="Выйти"
        >
          <LogOut size={18} aria-hidden />
        </button>
      </header>

      {back && (
        <Link href={back.href} className="app-back">
          <ArrowLeft size={16} aria-hidden />
          {back.label}
        </Link>
      )}
      <h1>{title}</h1>
      {subtitle && <p className="app-subtitle">{subtitle}</p>}
      {hint ? (
        <div className="hint">
          <Info size={18} aria-hidden />
          <span>{hint}</span>
        </div>
      ) : (
        <div style={{ height: tabs.length > 0 ? 0 : 22 }} />
      )}
      {tabs.length > 0 && (
        <nav className="tabs" aria-label={currentSection?.label} style={hint ? { marginTop: 0 } : undefined}>
          {tabs.map((page) => (
            <Link key={page.href} href={page.href} className="tab" aria-current={isUnder(pathname, page.href) ? "page" : undefined}>
              {page.label}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}
