"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ApprovalType, type DashboardData, type ReportResult } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { FinanceOverview, PRESETS, presetRange, type PresetKey } from "@/components/overview/finance-overview";
import { StatusBadge, type BadgeTone } from "@/components/status-badge";
import { formatCompact, formatMoney, formatQuantity, longDay, unitShort } from "@/lib/format";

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
/** …of which this many show at first, so the money figures below stay on the first screen. */
const ATTENTION_FOLDED = 3;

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
      badge: "Согласование",
      title: APPROVAL_TYPE_LABELS[a.type],
      text: `Ждёт вашего решения · от ${a.requestedBy.fullName}`,
      href: "/approvals",
      action: "Решить",
      primary: true,
    })),
    ...(attention.lowStocks ?? []).map((s) => ({
      key: `stock-${s.warehouseId}-${s.sku}`,
      tone: "warning" as const,
      badge: "Остаток",
      title: s.sku,
      text: `Осталось ${formatQuantity(s.available)} ${unitShort(s.unit)} на складе ${s.warehouseName}`,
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
  const [preset, setPreset] = useState<PresetKey>("month");
  const [showAllAttention, setShowAllAttention] = useState(false);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null); // null: server default = this month
  const canSeeSales = can("orders.view");
  const canEditPrices = can("products.price.edit");
  // prices change daily: until today's are entered, the overview says so first
  const [pricesStale, setPricesStale] = useState<string | null>(null);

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

  useEffect(() => {
    if (!accessToken || !canEditPrices) return;
    api
      .getDayPriceTable(accessToken)
      .then((t) => {
        const listStale = t.products.filter((p) => p.listSince !== t.today);
        // a client with its own price must get today's — one left on the general list needs nothing
        const clientsStale = t.clients.filter(
          (c) => Object.values(c.prices).some((v) => v && v.price !== null) && !Object.values(c.prices).some((v) => v?.since === t.today),
        );
        const parts = [
          listStale.length > 0 ? (listStale.length === t.products.length ? "общий прайс" : `общий прайс: ${listStale.map((p) => p.name).join(", ")}`) : null,
          clientsStale.length > 0 ? `клиентов: ${clientsStale.length}` : null,
        ].filter(Boolean);
        setPricesStale(parts.length > 0 ? `Не обновлены — ${parts.join(" · ")}` : null);
      })
      .catch(() => undefined);
  }, [accessToken, canEditPrices]);

  // "Продажи по менеджерам" is the managers report for the current month
  useEffect(() => {
    if (!accessToken || !canSeeSales) return;
    api
      .runReport(accessToken, "managers", {})
      .then(setManagers)
      .catch(() => undefined);
  }, [accessToken, canSeeSales]);

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const attention: AttentionItem[] = [
    ...(pricesStale
      ? [{ key: "prices-today", tone: "warning" as const, badge: "Цены", title: "Цены на сегодня не внесены", text: pricesStale, href: "/prices", action: "Внести цены" }]
      : []),
    ...(data ? buildAttention(data.attention) : []),
  ];
  const showsAttention = data && (pricesStale !== null || Object.values(data.attention).some((block) => block !== null));

  return (
    <main>
      <AppHeader
        title="Обзор"
        hint="Как идут продажи и что требует внимания сегодня. Нажмите «Открыть» — сразу перейдёте к нужному клиенту или заказу."
        actions={
          <div className="segmented" role="group" aria-label="Период">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                aria-pressed={preset === p.key}
                onClick={() => {
                  setPreset(p.key);
                  setRange(p.key === "month" ? null : presetRange(p.key));
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        }
      />

      {error && <p className="neg">{error}</p>}
      {!data && !error && <p className="small">Загрузка...</p>}

      {data && (
        <>
          {showsAttention && (
            <section className="panel" style={{ marginBottom: 24 }}>
              <div className="panel-head">
                <h2>Требует вашего внимания</h2>
                {attention.length > 0 && <span className="count">{attention.length}</span>}
                <span className="app-spacer" />
                <span className="small">{attention.length > 0 ? "Сначала — самое срочное" : `Сегодня, ${longDay(data.today)}`}</span>
              </div>
              {attention.length === 0 && (
                <p className="small" style={{ padding: "16px 20px" }}>
                  Срочных дел нет — всё спокойно.
                </p>
              )}
              {(showAllAttention ? attention : attention.slice(0, ATTENTION_FOLDED)).map((item) => (
                <div
                  key={item.key}
                  className="row"
                  style={{
                    flexWrap: "wrap",
                    gap: "12px 16px",
                    padding: "14px 20px",
                  }}
                >
                  <span style={{ width: 116, flex: "none" }}>
                    <StatusBadge tone={item.tone}>{item.badge}</StatusBadge>
                  </span>
                  <div style={{ flex: "1 1 300px", minWidth: 0 }}>
                    <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{item.title}</div>
                    <div className="small">{item.text}</div>
                  </div>
                  <Link href={item.href} className="btn ghost sm" style={{ color: "var(--accent-ink)" }}>
                    {item.action} →
                  </Link>
                </div>
              ))}
              {attention.length > ATTENTION_FOLDED && (
                <button type="button" className="btn sm ghost" style={{ margin: "6px 20px 12px" }} onClick={() => setShowAllAttention((v) => !v)}>
                  {showAllAttention ? "Свернуть" : `Показать все (${attention.length})`}
                </button>
              )}
            </section>
          )}

          <FinanceOverview
            range={range}
            middle={
              data.stock && (
                <section className="panel" style={{ marginBottom: 24 }}>
                  <div
                    className="panel-head"
                    style={{
                      borderBottom: data.stock.rows.length > 0 ? undefined : "none",
                    }}
                  >
                    <h2>Остатки готовой продукции</h2>
                    <span className={data.stock.running > 0 ? "small neg" : "small"}>
                      ·{" "}
                      {data.stock.products === 0
                        ? "товаров на складах пока нет"
                        : data.stock.running > 0
                          ? `заканчивается или нет в наличии: ${data.stock.running} из ${data.stock.products}`
                          : "сначала те, что заканчиваются"}
                    </span>
                    <span className="app-spacer" />
                    <Link href="/warehouses" style={{ fontWeight: 600, color: "var(--accent-ink)" }}>
                      Весь склад →
                    </Link>
                  </div>
                  {data.stock.rows.length > 0 && (
                    <div style={{ overflowX: "auto" }}>
                      <table className="tight">
                        <thead>
                          <tr>
                            <th>Товар</th>
                            <th className="num">На складе</th>
                            <th className="num">В резерве</th>
                            <th className="num">Можно продать</th>
                            <th>Состояние</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.stock.rows.map((row) => (
                            <tr key={row.productId}>
                              <td>
                                <Link href={`/products/${row.productId}`} style={{ fontWeight: 600 }}>
                                  {row.productName}
                                </Link>
                                <div className="small">{row.sku}</div>
                              </td>
                              <td className="num">{formatQuantity(row.onHand)}</td>
                              <td className="num muted">{formatQuantity(row.reserved)}</td>
                              <td className="num">
                                {(() => {
                                  // bags are also shown in tonnes, so a bag product doesn't look 15× bigger than bulk
                                  const kg = Number(/(\d+(?:[.,]\d+)?)\s*кг/i.exec(row.productName)?.[1]?.replace(",", ".") ?? 0);
                                  const isTonnes = unitShort(row.unit) === "т";
                                  return (
                                    <>
                                      <strong>{isTonnes || !kg ? formatQuantity(row.available) : formatQuantity((row.available * kg) / 1000)}</strong>{" "}
                                      <span className="small">{isTonnes || !kg ? unitShort(row.unit) : "т"}</span>
                                      {!isTonnes && kg > 0 && <div className="small">{formatQuantity(row.available)} {row.unit}</div>}
                                    </>
                                  );
                                })()}
                              </td>
                              <td>
                                <StatusBadge tone={STOCK_STATE[row.state].tone}>{STOCK_STATE[row.state].label}</StatusBadge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {data.stock.products > data.stock.rows.length && (
                    <div className="panel-foot small">
                      Показаны {data.stock.rows.length} из {data.stock.products} — сначала те, что заканчиваются.
                    </div>
                  )}
                </section>
              )
            }
          />

          {managers && managers.rows.length > 0 && (
            <section className="panel">
              <div className="panel-head">
                <h2>Продажи по менеджерам</h2>
                <span className="small">· этот месяц</span>
              </div>
              <table className="tight">
                <thead>
                  <tr>
                    <th>Менеджер</th>
                    <th className="num">Заказов</th>
                    <th className="num">Сумма заказов</th>
                    <th className="num" title="Какая часть заказанного уже отгружена">Отгружено, %</th>
                  </tr>
                </thead>
                <tbody>
                  {managers.rows.map((row) => {
                    const ordered = Number(row.ordered ?? 0);
                    const shipped = Number(row.shipped ?? 0);
                    return (
                      <tr key={String(row.group)}>
                        <td>{row.group}</td>
                        <td className="num">{row.orders}</td>
                        <td className="num" title={formatMoney(ordered)}>{formatCompact(ordered)}</td>
                        <td className="num">{ordered > 0 ? `${Math.round((shipped / ordered) * 100)}%` : "—"}</td>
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
