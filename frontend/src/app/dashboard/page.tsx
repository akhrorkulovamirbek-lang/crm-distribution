"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ApprovalType, type DashboardData, type ReportResult } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { FinanceOverview } from "@/components/overview/finance-overview";
import { StatusBadge, type BadgeTone } from "@/components/status-badge";
import { formatCompact, formatQuantity, longDay } from "@/lib/format";

const APPROVAL_TYPE_LABELS: Record<ApprovalType, string> = {
  CREDIT_LIMIT_EXCEEDED: "Превышение лимита",
  ORDER_EDIT: "Изменение заказа",
  ORDER_CANCEL: "Отмена заказа",
  BONUS_ADJUSTMENT: "Изменение бонуса",
  DEBT_ADJUSTMENT: "Корректировка долга",
  OTHER: "Запрос",
};

const STOCK_STATE: Record<NonNullable<DashboardData["stock"]>["rows"][number]["state"], { tone: BadgeTone; label: string }> = {
  OUT: { tone: "danger", label: "Нет в наличии" },
  LOW: { tone: "warning", label: "Заканчивается" },
  OK: { tone: "success", label: "В наличии" },
};

/** How many rows "Требует вашего внимания" shows before it stops being a glance. */
const ATTENTION_ROWS = 6;

interface AttentionItem {
  key: string;
  tone: BadgeTone;
  badge: string;
  title: string;
  text: string;
  href: string;
  action: string;
  primary?: boolean;
}

/** One list out of the four things the server flags, most urgent kind first (as in the design). */
function buildAttention(attention: DashboardData["attention"]): AttentionItem[] {
  return [
    ...(attention.overdue ?? []).map((o) => ({
      key: `overdue-${o.legalEntityId}`,
      tone: "danger" as const,
      badge: "Просрочка",
      title: o.legalEntityName,
      text: `Просрочено ${formatCompact(o.overdueDebt)}, ${o.daysOverdue} дн.`,
      href: `/clients/${o.clientId}`,
      action: "Открыть",
    })),
    ...(attention.creditLimits ?? []).map((c) => ({
      key: `limit-${c.legalEntityId}`,
      tone: "warning" as const,
      badge: "Лимит",
      title: c.legalEntityName,
      text: c.used > c.limit ? `Лимит превышен на ${formatCompact(c.used - c.limit)}` : `Использовано ${c.percent}% лимита`,
      href: `/clients/${c.clientId}`,
      action: "Открыть",
    })),
    ...(attention.approvals ?? []).map((a) => ({
      key: `approval-${a.id}`,
      tone: "info" as const,
      badge: "Решение",
      title: APPROVAL_TYPE_LABELS[a.type],
      text: `Ждёт вашего решения · от ${a.requestedBy.fullName}`,
      href: "/approvals",
      action: "Решить",
      primary: true,
    })),
    ...(attention.lowStocks ?? []).map((s) => ({
      key: `stock-${s.warehouseId}-${s.sku}`,
      tone: "neutral" as const,
      badge: "Остаток",
      title: s.sku,
      text: `Осталось ${formatQuantity(s.available)} ${s.unit} на складе ${s.warehouseName}`,
      href: `/products/${s.productId}`,
      action: "Открыть",
    })),
  ].slice(0, ATTENTION_ROWS);
}

export default function DashboardPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [managers, setManagers] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canSeeSales = can("orders.view");

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken) return;
    api
      .getDashboard(accessToken)
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  // "Продажи по менеджерам" is the managers report for the current month
  useEffect(() => {
    if (!accessToken || !canSeeSales) return;
    api.runReport(accessToken, "managers", {}).then(setManagers).catch(() => undefined);
  }, [accessToken, canSeeSales]);

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const attention = data ? buildAttention(data.attention) : [];
  const showsAttention = data && Object.values(data.attention).some((block) => block !== null);

  return (
    <main>
      <AppHeader
        title="Обзор"
        subtitle={data ? `Сегодня, ${longDay(data.today)}` : undefined}
        hint="Здесь видно, как идут продажи и что требует внимания. Нажмите «Открыть», чтобы сразу перейти к нужному клиенту или заказу."
      />

      {error && <p className="neg">{error}</p>}
      {!data && !error && <p className="small">Загрузка...</p>}

      {data && (
        <>
          <FinanceOverview />

          {data.stock && (
            <section className="card" style={{ marginBottom: 24 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                <div>
                  <h2>Остатки на складах</h2>
                  <div className={data.stock.running > 0 ? "small neg" : "small"}>
                    {data.stock.products === 0
                      ? "Товаров на складах пока нет"
                      : data.stock.running > 0
                        ? `Заканчивается или нет в наличии: ${data.stock.running} из ${data.stock.products}`
                        : `Товаров: ${data.stock.products}, всё в наличии`}
                  </div>
                </div>
                <Link href="/warehouses" className="btn">
                  Все остатки
                </Link>
              </div>
              {data.stock.rows.length > 0 && (
                <table className="tight">
                  <thead>
                    <tr>
                      <th>Товар</th>
                      <th className="num">На складе</th>
                      <th className="num">В резерве</th>
                      <th className="num">Доступно</th>
                      <th>Состояние</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.stock.rows.map((row) => (
                      <tr key={row.productId}>
                        <td>
                          {row.productName}
                          <div className="small">{row.sku}</div>
                        </td>
                        <td className="num">{formatQuantity(row.onHand)}</td>
                        <td className="num">{formatQuantity(row.reserved)}</td>
                        <td className="num">
                          <strong>{formatQuantity(row.available)}</strong> {row.unit}
                        </td>
                        <td>
                          <StatusBadge tone={STOCK_STATE[row.state].tone}>{STOCK_STATE[row.state].label}</StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {data.stock.products > data.stock.rows.length && (
                <p className="small" style={{ marginTop: 10 }}>
                  Показаны {data.stock.rows.length} из {data.stock.products} — сначала те, что заканчиваются.
                </p>
              )}
            </section>
          )}

          <div style={{ marginBottom: 24 }}>
            {showsAttention && (
              <section className="card">
                <h2 style={{ marginBottom: 4 }}>Требует вашего внимания</h2>
                {attention.length === 0 && <p className="small" style={{ paddingTop: 12 }}>Срочных дел нет — всё спокойно.</p>}
                {attention.map((item) => (
                  <div key={item.key} className="row">
                    <StatusBadge tone={item.tone}>{item.badge}</StatusBadge>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ overflowWrap: "anywhere" }}>{item.title}</div>
                      <div className="small">{item.text}</div>
                    </div>
                    <Link href={item.href} className={item.primary ? "btn pri" : "btn"}>
                      {item.action}
                    </Link>
                  </div>
                ))}
              </section>
            )}
          </div>

          {managers && managers.rows.length > 0 && (
            <section className="card" style={{ marginTop: 24 }}>
              <h2 style={{ marginBottom: 14 }}>Продажи по менеджерам за месяц</h2>
              <table className="tight">
                <thead>
                  <tr>
                    <th>Менеджер</th>
                    <th className="num">Заказов</th>
                    <th className="num">Сумма</th>
                    <th className="num">Отгружено</th>
                  </tr>
                </thead>
                <tbody>
                  {managers.rows.map((row) => {
                    const ordered = Number(row.ordered ?? 0);
                    const shipped = Number(row.shipped ?? 0);
                    return (
                      <tr key={String(row.group)}>
                        <td style={{ padding: "14px 16px" }}>{row.group}</td>
                        <td className="num" style={{ padding: "14px 16px" }}>{row.orders}</td>
                        <td className="num" style={{ padding: "14px 16px" }}>{formatCompact(ordered)}</td>
                        <td className="num" style={{ padding: "14px 16px" }}>{ordered > 0 ? `${Math.round((shipped / ordered) * 100)}%` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </main>
  );
}
