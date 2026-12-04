"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type OverviewData } from "@/lib/api-client";
import { formatCompact, formatDay, formatMoney, formatQuantity, weekdayOf } from "@/lib/format";

export type PresetKey = "today" | "week" | "month" | "quarter" | "year";

export const PRESETS: { key: PresetKey; label: string }[] = [
  { key: "today", label: "Сегодня" },
  { key: "week", label: "7 дней" },
  { key: "month", label: "Месяц" },
  { key: "quarter", label: "Квартал" },
  { key: "year", label: "Год" },
];

const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Dates of a preset, from the viewer's today. Only called from a click, never in render. */
export function presetRange(key: PresetKey): { from: string; to: string } {
  const now = new Date();
  const to = iso(now);
  const start = new Date(now);
  if (key === "week") start.setDate(now.getDate() - 6);
  if (key === "month") start.setDate(1);
  if (key === "quarter") start.setMonth(Math.floor(now.getMonth() / 3) * 3, 1);
  if (key === "year") start.setMonth(0, 1);
  return { from: key === "today" ? to : iso(start), to };
}

function Money({ value, tone }: { value: number; tone?: "neg" | "pos" }) {
  return (
    <span className={tone === "neg" ? "neg" : undefined} style={tone === "pos" ? { color: "var(--success)" } : undefined}>
      {formatMoney(value)}
    </span>
  );
}

/** One "label … value" line inside a card. */
function Line({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderTop: "1px solid var(--border)", fontWeight: strong ? 700 : 400 }}>
      <span className={strong ? undefined : "small"} style={{ color: strong ? undefined : "var(--text-muted)" }}>
        {label}
      </span>
      <span style={{ textAlign: "right" }}>{children}</span>
    </div>
  );
}

function TopTable({ title, rows, empty }: { title: string; rows: { name: string; tonnes: number; amount: number }[]; empty: string }) {
  const max = Math.max(...rows.map((r) => r.tonnes), 0);
  return (
    <section className="card">
      <h2 style={{ marginBottom: 12 }}>{title}</h2>
      {rows.length === 0 && <p className="small">{empty}</p>}
      {rows.map((r, i) => (
        <div key={r.name} style={{ padding: "9px 0", borderTop: i ? "1px solid var(--border)" : undefined }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span style={{ overflowWrap: "anywhere" }}>
              <span className="small">{i + 1}.</span> {r.name}
            </span>
            <span style={{ whiteSpace: "nowrap" }}>
              <strong>{formatQuantity(r.tonnes)} т</strong> <span className="small">· {formatCompact(r.amount)}</span>
            </span>
          </div>
          <div className="meter" style={{ marginTop: 6, height: 6 }}>
            <i style={{ width: `${max ? Math.max((r.tonnes / max) * 100, 2) : 0}%` }} />
          </div>
        </div>
      ))}
    </section>
  );
}

/** The money-and-tonnes half of Обзор: KPIs, shipments by day, settlements; then `middle` (the
 * stock panel), cash, tops and supplier prepayments. The period is chosen in the page head. */
export function FinanceOverview({ range, middle }: { range: { from: string; to: string } | null; middle?: React.ReactNode }) {
  const { accessToken } = useAuth();
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [measure, setMeasure] = useState<"tonnes" | "amount">("tonnes");

  useEffect(() => {
    if (!accessToken) return;
    api
      .getOverview(accessToken, range?.from, range?.to)
      .then((next) => {
        setData(next);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось загрузить показатели"));
  }, [accessToken, range]);

  if (error) return <p className="neg">{error}</p>;
  if (!data) return <p className="small">Загрузка...</p>;

  const { sales, profit, cashIn, cashOut, clientsBalance, suppliers } = data;
  const dynamics = sales?.dynamics ?? [];
  const peak = Math.max(...dynamics.map((p) => p[measure]), 0);
  const showEveryLabel = dynamics.length <= 14;
  const cashNet = cashIn && cashOut ? cashIn.total - cashOut.total : null;
  const periodText = data.period.from === data.period.to ? formatDay(data.period.from) : `${formatDay(data.period.from)} — ${formatDay(data.period.to)}`;

  return (
    <>
      <div className="kpis">
        {sales && (
          <>
            <div className="card">
              <div className="kpi-label">Оборот</div>
              <div className="kpi-value" title={formatMoney(sales.turnover)}>{formatCompact(sales.turnover)}</div>
              <div className="small">отгружено · {periodText}</div>
            </div>
            <div className="card">
              <div className="kpi-label">Продано</div>
              <div className="kpi-value">
                {formatQuantity(sales.tonnes)} <small>т</small>
              </div>
              <div className="small">машин: {sales.shipments}</div>
            </div>
          </>
        )}
        {profit && (
          <div className="card">
            <div className="kpi-label">Прибыль</div>
            <div className="kpi-value" title={profit.revenue > 0 ? formatMoney(profit.profit) : undefined} style={profit.profit < 0 ? { color: "var(--danger)" } : undefined}>
              {profit.revenue > 0 ? formatCompact(profit.profit) : "—"}
            </div>
            <div className="small">
              {profit.margin !== null ? (
                `рентабельность ${profit.margin}%`
              ) : (
                <Link href="/prices" style={{ color: "var(--accent-ink)" }}>
                  укажите себестоимость →
                </Link>
              )}
            </div>
          </div>
        )}
        {cashNet !== null && (
          <div className="card">
            <div className="kpi-label">Приход − расход за период</div>
            <div className="kpi-value" title={formatMoney(cashNet)} style={cashNet < 0 ? { color: "var(--danger)" } : undefined}>
              {cashNet >= 0 ? "+" : ""}
              {formatCompact(cashNet)}
            </div>
            <div className="small">
              сколько денег сейчас — в <Link href="/cash">Кассе</Link>
            </div>
          </div>
        )}
      </div>

      {profit && profit.margin !== null && profit.productsWithoutCost.length > 0 && (
        <p className="small" style={{ margin: "-8px 0 18px" }}>
          Прибыль не считается по товарам без себестоимости: {profit.productsWithoutCost.join(", ")}.{" "}
          <Link href="/prices">Указать себестоимость</Link>
        </p>
      )}

      {(sales || clientsBalance || suppliers) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16, marginBottom: 24 }}>
        {sales && (
          <section className="card" style={{ flex: "2 1 480px", minWidth: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <h2>Отгрузки по дням</h2>
                <span className="small">{measure === "tonnes" ? "тонн" : "сумма"} · {periodText}</span>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" className="chip" aria-pressed={measure === "tonnes"} onClick={() => setMeasure("tonnes")} style={{ height: 30, fontSize: 13 }}>
                  Тонны
                </button>
                <button type="button" className="chip" aria-pressed={measure === "amount"} onClick={() => setMeasure("amount")} style={{ height: 30, fontSize: 13 }}>
                  Сумма
                </button>
              </div>
            </div>
            {peak === 0 ? (
              <p className="small">За этот период отгрузок не было</p>
            ) : (
              <>
                <div className="bars" style={{ gap: dynamics.length > 20 ? 3 : 8 }}>
                  {dynamics.map((p) => (
                    <div
                      key={p.label}
                      className={p[measure] === peak ? "bar on" : "bar"}
                      style={{ height: `${p[measure] ? Math.max((p[measure] / peak) * 100, 3) : 0}%`, borderRadius: dynamics.length > 20 ? "4px 4px 0 0" : undefined }}
                      title={`${sales.groupedBy === "month" ? `${MONTHS[Number(p.label.slice(5, 7)) - 1]} ${p.label.slice(0, 4)}` : formatDay(p.label)}: ${formatQuantity(p.tonnes)} т · ${formatMoney(p.amount)}`}
                    />
                  ))}
                </div>
                <div className="axis" style={{ gap: dynamics.length > 20 ? 3 : 8 }}>
                  {dynamics.map((p, i) => (
                    <span key={p.label} style={{ fontSize: 12 }}>
                      {sales.groupedBy === "month"
                        ? MONTHS[Number(p.label.slice(5, 7)) - 1]
                        : showEveryLabel
                          ? dynamics.length <= 7
                            ? weekdayOf(p.label)
                            : Number(p.label.slice(8))
                          : i % 5 === 0 || i === dynamics.length - 1
                            ? Number(p.label.slice(8))
                            : ""}
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

          {(clientsBalance || suppliers) && (
          <section className="card" style={{ flex: "1 1 300px", minWidth: 0, display: "flex", flexDirection: "column" }}>
            <h2>Взаиморасчёты</h2>
            <p className="small" style={{ marginBottom: 8 }}>На сегодня, без учёта периода</p>
            {clientsBalance && (
              <>
                <Line label="Клиенты должны нам" strong>
                  <Link href="/debts">
                    <Money value={clientsBalance.owe} tone={clientsBalance.owe > 0 ? "neg" : undefined} />
                  </Link>
                </Line>
                {clientsBalance.overdue > 0 && (
                  <Line label="из них просрочено">
                    <Money value={clientsBalance.overdue} tone="neg" />
                  </Line>
                )}
                <Line label="Предоплаты клиентов у нас">{formatMoney(clientsBalance.prepaid)}</Line>
              </>
            )}
            {suppliers && (
              <>
                <Line label="Мы должны поставщикам сырья" strong>
                  <Link href="/suppliers">
                    <Money value={suppliers.weOwe} tone={suppliers.weOwe > 0 ? "neg" : undefined} />
                  </Link>
                </Line>
                {suppliers.owe.map((s) => (
                  <Line key={s.supplierId} label={s.name}>
                    {formatMoney(s.amount)}
                  </Line>
                ))}
              </>
            )}
            <div style={{ flex: 1 }} />
            {clientsBalance && (
              <Link href="/debts" style={{ fontWeight: 600, paddingTop: 10 }}>
                Все долги и оплаты →
              </Link>
            )}
          </section>
          )}
        </div>
      )}

      {middle}

      {(cashIn || cashOut || suppliers) && (
        <div className="grid2" style={{ marginBottom: 24 }}>
        {(cashIn || cashOut) && (
          <section className="card">
            <h2 style={{ marginBottom: 8 }}>Касса</h2>
            {cashIn && (
              <>
                <div className="lbl" style={{ margin: "10px 0 2px" }}>Приход — оплаты клиентов</div>
                <Line label="Наличные">{formatMoney(cashIn.cash)}</Line>
                <Line label="Перечисление">{formatMoney(cashIn.transfer)}</Line>
                <Line label="Всего пришло" strong>
                  <Money value={cashIn.total} tone="pos" />
                </Line>
              </>
            )}
            {cashOut && (
              <>
                <div className="lbl" style={{ margin: "16px 0 2px" }}>Расход</div>
                <Line label="Наличные">{formatMoney(cashOut.cash)}</Line>
                <Line label="Перечисление">{formatMoney(cashOut.transfer)}</Line>
                <Line label="Всего ушло" strong>
                  <Money value={cashOut.total} tone={cashOut.total > 0 ? "neg" : undefined} />
                </Line>
                <div className="small" style={{ marginTop: 6 }}>
                  из них поставщикам {formatMoney(cashOut.toSuppliers)}, прочие расходы {formatMoney(cashOut.otherExpenses)} ·{" "}
                  <Link href="/expenses">все расходы</Link>
                </div>
              </>
            )}
          </section>
        )}
          {suppliers && (
            <section className="card">
              <h2 style={{ marginBottom: 8 }}>Переплаты поставщикам</h2>
              <p className="small" style={{ marginBottom: 6 }}>Где мы заплатили вперёд и ждём сырьё</p>
              {suppliers.prepaidTo.length === 0 ? (
                <p className="small" style={{ paddingTop: 8 }}>Переплат нет.</p>
              ) : (
                <>
                  {suppliers.prepaidTo.map((s) => (
                    <Line key={s.supplierId} label={s.name}>
                      <Money value={s.amount} tone="pos" />
                    </Line>
                  ))}
                  <Line label="Всего предоплачено" strong>
                    {formatMoney(suppliers.prepaid)}
                  </Line>
                </>
              )}
            </section>
          )}
        </div>
      )}

      {sales && (
        <div className="grid2" style={{ marginBottom: 24 }}>
          <TopTable title="Топ клиентов" rows={sales.topClients} empty="За этот период отгрузок не было" />
          <TopTable title="Топ марок с упаковкой" rows={sales.topGrades} empty="За этот период отгрузок не было" />
        </div>
      )}

    </>
  );
}
