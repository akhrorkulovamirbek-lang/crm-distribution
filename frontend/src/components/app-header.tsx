"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  Bell,
  CircleCheck,
  ClipboardList,
  Factory,
  Gift,
  LayoutGrid,
  LogOut,
  Moon,
  Package,
  Plus,
  Receipt,
  SlidersHorizontal,
  Tag,
  Truck,
  Users,
  Wallet,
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
  showsPendingApprovals?: boolean;
}

interface Group {
  /** Group heading in the menu; none for the top group (Обзор, Согласования). */
  title?: string;
  sections: Section[];
}

/** The menu by task, not by table: Продажи · Производство · Финансы. Hiding a page is only a
 * convenience: its API checks the permission itself. */
const GROUPS: Group[] = [
  {
    sections: [
      { label: "Обзор", icon: LayoutGrid, pages: [{ href: "/dashboard", label: "Обзор" }] },
      {
        label: "Согласования",
        icon: CircleCheck,
        showsPendingApprovals: true,
        pages: [{ href: "/approvals", label: "Согласования", anyOf: ["approvals.view"] }],
      },
    ],
  },
  {
    title: "Продажи",
    sections: [
      { label: "Заказы", icon: ClipboardList, pages: [{ href: "/orders", label: "Заказы", anyOf: ["orders.view"] }] },
      { label: "Клиенты", icon: Users, pages: [{ href: "/clients", label: "Клиенты", anyOf: ["clients.view"] }] },
      { label: "Цены", icon: Tag, pages: [{ href: "/prices", label: "Цены", anyOf: ["products.price.edit"] }] },
      { label: "Бонусы", icon: Gift, pages: [{ href: "/bonuses", label: "Бонусы", anyOf: ["bonuses.view"] }] },
    ],
  },
  {
    title: "Производство",
    sections: [
      { label: "Весовая", icon: Truck, pages: [{ href: "/weighing", label: "Весовая", anyOf: ["weighing.view"] }] },
      {
        label: "Склад",
        icon: Package,
        pages: [
          // остатки first: "сколько есть на складе?" is why most people open this section
          { href: "/warehouses", label: "Остатки", anyOf: ["warehouse.view"] },
          { href: "/products", label: "Товары", anyOf: ["products.view"] },
        ],
      },
    ],
  },
  {
    title: "Финансы",
    sections: [
      {
        label: "Долги и оплаты",
        icon: Wallet,
        pages: [
          { href: "/debts", label: "Задолженность", anyOf: ["finance.debt.view"] },
          { href: "/payments", label: "Оплаты", anyOf: ["finance.debt.view"] },
        ],
      },
      { label: "Поставщики", icon: Factory, pages: [{ href: "/suppliers", label: "Поставщики", anyOf: ["suppliers.view"] }] },
      { label: "Расходы", icon: Receipt, pages: [{ href: "/expenses", label: "Расходы", anyOf: ["suppliers.view"] }] },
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
    ],
  },
];

const SETTINGS: Section = {
  label: "Настройки",
  icon: SlidersHorizontal,
  pages: [
    { href: "/users", label: "Сотрудники", anyOf: ["system.users"] },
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
    { href: "/audit", label: "Журнал действий", anyOf: ["system.audit"] },
  ],
};

const isUnder = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

export interface AppHeaderProps {
  title: ReactNode;
  /** One muted line under the title: counts, the date, who and where. */
  subtitle?: string;
  /** One sentence under the title on what this screen is for and what to press. */
  hint?: string;
  /** The page's own buttons, to the right of the title (the main one `btn dark`). */
  actions?: ReactNode;
  /** Something next to the title on the same line — a status chip on a card. */
  titleAside?: ReactNode;
  /** A "← back to the list" link above the title, for cards and forms. */
  back?: { href: string; label: string };
  /** Bump to make the bell's unread count refetch (the notifications page does). */
  refreshKey?: number;
}

const initials = (fullName: string) =>
  fullName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

/** The app shell every signed-in page renders: sidebar, top bar (search, «Новый заказ»,
 * notifications, theme, the user), then the page's own title, its one-line purpose, its actions
 * and section tabs. */
export function AppHeader({ title, subtitle, hint, actions, titleAside, back, refreshKey = 0 }: AppHeaderProps) {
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

  const visible = (section: Section): Section => ({
    ...section,
    pages: section.pages.filter((page) => !page.anyOf || page.anyOf.some(can)),
  });
  const groups = GROUPS.map((group) => ({
    ...group,
    sections: group.sections.map(visible).filter((section) => section.pages.length > 0),
  })).filter((group) => group.sections.length > 0);
  const settings = visible(SETTINGS);
  const allSections = [...groups.flatMap((g) => g.sections), settings];

  const currentSection = allSections.find((section) => section.pages.some((page) => isUnder(pathname, page.href)));
  const tabs = currentSection && currentSection.pages.length > 1 ? currentSection.pages : [];

  const renderSection = (section: Section) => (
    <Link
      key={section.label}
      href={section.pages[0].href}
      className="app-nav-link"
      aria-current={section === currentSection ? "page" : undefined}
    >
      <section.icon size={20} strokeWidth={1.8} aria-hidden />
      <span style={{ flex: 1 }}>{section.label}</span>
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
            Ц
          </span>
          <span className="app-brand-name">
            <b>Цемент ERP</b>
          </span>
        </div>
        <nav className="app-nav" aria-label="Главное меню">
          {groups.map((group, index) => (
            <div key={group.title ?? index} className="app-nav-group">
              {group.title && <div className="app-nav-title">{group.title}</div>}
              {group.sections.map(renderSection)}
            </div>
          ))}
          <div className="app-spacer" />
          {settings.pages.length > 0 && renderSection(settings)}
        </nav>
      </aside>

      <header className="app-topbar">
        <GlobalSearch />
        <span className="app-spacer" />
        {can("orders.create") && (
          <Link href="/orders/new" className="btn pri">
            <Plus size={18} strokeWidth={2.2} aria-hidden />
            Новый заказ
          </Link>
        )}
        <Link href="/notifications" className="btn icon" aria-label={`Уведомления${unreadCount > 0 ? `: ${unreadCount} новых` : ""}`}>
          <Bell size={20} strokeWidth={1.8} aria-hidden />
          {unreadCount > 0 && <span className="btn-dot">{unreadCount > 99 ? "99+" : unreadCount}</span>}
        </Link>
        <button type="button" className="btn icon" onClick={toggleTheme} aria-label="Тёмная или светлая тема" title="Тема">
          <Moon size={18} strokeWidth={1.8} aria-hidden />
        </button>
        {user && (
          <span className="app-user" title={`${user.fullName}${user.role ? ` — ${user.role.name}` : ""}`}>
            <span className="app-avatar">{initials(user.fullName)}</span>
            <span className="app-user-name">
              <b>{user.fullName}</b>
              {user.role && <span>{user.role.name}</span>}
            </span>
          </span>
        )}
        <button
          type="button"
          className="btn ghost icon"
          onClick={() => logout().then(() => router.replace("/login"))}
          aria-label="Выйти из системы"
          title="Выйти"
        >
          <LogOut size={18} aria-hidden />
        </button>
      </header>

      {back && (
        <Link href={back.href} className="app-back">
          <ArrowLeft size={14} aria-hidden />
          {back.label}
        </Link>
      )}
      <div className="page-head">
        <div className="page-head-text">
          {titleAside ? (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
              <h1>{title}</h1>
              {titleAside}
            </div>
          ) : (
            <h1>{title}</h1>
          )}
          {subtitle && <p className="app-subtitle">{subtitle}</p>}
          {hint && <p className="hint">{hint}</p>}
        </div>
        {actions && <div className="page-head-actions">{actions}</div>}
      </div>
      {tabs.length > 0 && (
        <nav className="tabs" aria-label={currentSection?.label}>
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
