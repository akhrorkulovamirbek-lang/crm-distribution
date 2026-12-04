"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, PACKAGING_LABELS, type OrderRecord, type OrderStatus } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { ExportButton } from "@/components/export-button";
import { StatusBadge } from "@/components/status-badge";
import { ColumnFilterHeader, isFilterActive, type ColumnFilterSpec, type ColumnFilterValue } from "@/components/column-filter";
import { EditOrderDialog } from "@/components/orders/edit-order-dialog";
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from "@/lib/order-status";
import { formatMoney, formatQuantity, plural } from "@/lib/format";

/** The quick filters above the list: the states a manager actually looks for. */
const QUICK: { label: string; statuses: OrderStatus[] | null }[] = [
  { label: "Все", statuses: null },
  {
    label: "В работе",
    statuses: ["CONFIRMED", "READY_TO_SHIP", "PARTIALLY_SHIPPED"],
  },
  { label: "На согласовании", statuses: ["PENDING_APPROVAL"] },
  { label: "Черновики", statuses: ["DRAFT"] },
  { label: "Закрытые", statuses: ["CLOSED"] },
  { label: "Отменённые", statuses: ["CANCELLED", "REJECTED"] },
];

const PAGE_SIZE = 50;

type ColKey = "number" | "date" | "client" | "manager" | "vehicle" | "grade" | "packaging" | "tonnes" | "price" | "amount" | "status";
type Filters = Partial<Record<ColKey, ColumnFilterValue>>;

const NUMERIC: ColKey[] = ["tonnes", "price", "amount"];
const RANGE: ColKey[] = ["tonnes", "price", "amount"];

/** Tonnes of a line; a bag counts by the weight in the product's name («М400 в мешках 50 кг»). */
const weightOf = (unit: string, quantity: number, productName: string) => {
  const u = unit.trim().toLowerCase();
  if (u === "т" || u === "тн" || u.startsWith("тонн")) return quantity;
  if (u === "кг" || u.startsWith("килограмм")) return quantity / 1000;
  const kg = /(\d+(?:[.,]\d+)?)\s*кг/i.exec(productName);
  return kg ? (quantity * Number(kg[1].replace(",", "."))) / 1000 : 0;
};
const tonnesOf = (o: OrderRecord) => o.items.reduce((sum, i) => sum + weightOf(i.unit, Number(i.quantity), i.product.name), 0);
const amountOf = (o: OrderRecord) => o.items.reduce((sum, i) => sum + Number(i.amount), 0);
/** Price per tonne of the order: its sum over its weight (one grade — just that grade's price). */
const priceOf = (o: OrderRecord) => {
  const t = tonnesOf(o);
  return t > 0 ? amountOf(o) / t : o.items.length === 1 ? Number(o.items[0].price) : 0;
};
const dateOf = (o: OrderRecord) => new Date(o.createdAt).toLocaleDateString("ru-RU");

function textOf(o: OrderRecord, key: ColKey): string {
  switch (key) {
    case "number":
      return o.orderNumber;
    case "date":
      return dateOf(o);
    case "client":
      return o.client.name;
    case "manager":
      return o.assignedManager.fullName;
    case "vehicle":
      return o.vehicleNumber ?? "Не указана";
    case "grade":
      return [...new Set(o.items.map((i) => i.product.name))].join(", ");
    case "packaging":
      return o.packaging ? PACKAGING_LABELS[o.packaging] : "Не указана";
    case "status":
      return ORDER_STATUS_LABELS[o.status];
    default:
      return "";
  }
}

function numberOf(o: OrderRecord, key: ColKey): number {
  if (key === "tonnes") return tonnesOf(o);
  if (key === "price") return priceOf(o);
  if (key === "amount") return amountOf(o);
  if (key === "date") return new Date(o.createdAt).getTime();
  return 0;
}

const num = (text: string | undefined) => {
  if (!text || text.trim() === "") return null;
  const n = Number(text.replace(/\s/g, "").replace(",", "."));
  return Number.isNaN(n) ? null : n;
};

function passes(o: OrderRecord, key: ColKey, f: ColumnFilterValue): boolean {
  if (f.values && f.values.length) return f.values.includes(textOf(o, key));
  const min = num(f.min);
  const max = num(f.max);
  const v = numberOf(o, key);
  return (min === null || v >= min) && (max === null || v <= max);
}

function applyFilters(rows: OrderRecord[], filters: Filters, skip?: ColKey) {
  const entries = (Object.entries(filters) as [ColKey, ColumnFilterValue][]).filter(([k]) => k !== skip);
  return rows.filter((o) => entries.every(([k, f]) => passes(o, k, f)));
}

function specFor(key: ColKey, rows: OrderRecord[]): ColumnFilterSpec {
  if (RANGE.includes(key)) return { kind: "range" };
  const counts = new Map<string, { count: number; at: number }>();
  for (const o of rows) {
    const t = textOf(o, key);
    const prev = counts.get(t);
    counts.set(t, {
      count: (prev?.count ?? 0) + 1,
      at: Math.max(prev?.at ?? 0, new Date(o.createdAt).getTime()),
    });
  }
  return {
    kind: "values",
    options: [...counts.entries()]
      // dates and numbers newest first, the rest alphabetically
      .sort((a, b) => (key === "date" || key === "number" ? b[1].at - a[1].at : a[0].localeCompare(b[0], "ru")))
      .map(([value, { count }]) => ({ value, label: value, count })),
  };
}

function sortRows(rows: OrderRecord[], sort: { key: ColKey; dir: 1 | -1 }) {
  const numeric = NUMERIC.includes(sort.key) || sort.key === "date" || sort.key === "number";
  const value = (o: OrderRecord) => (sort.key === "number" ? new Date(o.createdAt).getTime() : numberOf(o, sort.key));
  return [...rows].sort((a, b) => sort.dir * (numeric ? value(a) - value(b) : textOf(a, sort.key).localeCompare(textOf(b, sort.key), "ru")));
}

export default function OrdersPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();

  const [orders, setOrders] = useState<OrderRecord[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [quickIndex, setQuickIndex] = useState(0);
  const [filters, setFilters] = useState<Filters>({});
  const [sort, setSort] = useState<{ key: ColKey; dir: 1 | -1 }>({
    key: "date",
    dir: -1,
  });
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<OrderRecord | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listOrders(accessToken)
      .then(setOrders)
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  useEffect(load, [load]);

  function setFilter(key: ColKey, value: ColumnFilterValue | undefined) {
    setFilters((current) => {
      const next = { ...current };
      if (value && isFilterActive(value)) next[key] = value;
      else delete next[key];
      return next;
    });
    setPage(1);
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const canEdit = can("orders.edit");
  const statuses = QUICK[quickIndex].statuses;
  const base = (orders ?? []).filter((o) => !statuses || statuses.includes(o.status));
  const rows = sortRows(applyFilters(base, filters), sort);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const shown = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const totalTonnes = rows.reduce((sum, o) => sum + tonnesOf(o), 0);
  const totalAmount = rows.reduce((sum, o) => sum + amountOf(o), 0);
  const filtered = Object.keys(filters).length > 0;

  const columns: { key: ColKey; label: string }[] = [
    // the sum and the state right after who and when; the details of the load after
    { key: "number", label: "Заказ" },
    { key: "date", label: "Дата" },
    { key: "client", label: "Клиент" },
    { key: "amount", label: "Сумма" },
    { key: "status", label: "Состояние" },
    { key: "tonnes", label: "Тонн" },
    { key: "grade", label: "Марка" },
    { key: "packaging", label: "Упаковка" },
    { key: "vehicle", label: "Машина" },
    { key: "price", label: "Цена за т" },
    { key: "manager", label: "Менеджер" },
  ];

  return (
    <main>
      <AppHeader
        title="Заказы"
        hint="Нажмите на строку, чтобы открыть заказ. Карандаш — быстро поменять машину, упаковку или объём. Название колонки — выбрать значения, «от / до» и сортировку."
        actions={<ExportButton type="orders" requires={["orders.export", "orders.view"]} />}
      />

      <div className="tabs" role="tablist" aria-label="Статус заказа">
        {QUICK.map((q, index) => (
          <button
            key={q.label}
            type="button"
            role="tab"
            className="tab"
            aria-selected={index === quickIndex}
            onClick={() => {
              setQuickIndex(index);
              setPage(1);
            }}
          >
            {q.label}
            {orders && (
              <span className={index === quickIndex ? "tab-count on" : "tab-count"}>
                {q.statuses ? orders.filter((o) => q.statuses!.includes(o.status)).length : orders.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {filtered && (
        <div className="toolbar">
          <button
            type="button"
            className="btn ghost"
            style={{ color: "var(--accent-ink)" }}
            onClick={() => {
              setFilters({});
              setPage(1);
            }}
          >
            Сбросить фильтры
          </button>
        </div>
      )}

      {note && (
        <p className="small" style={{ marginBottom: 12 }}>
          {note}
        </p>
      )}
      {listError && <p className="neg">{listError}</p>}

      <section className="panel" aria-label="Список заказов">
        <div style={{ overflowX: "auto" }}>
          <table className="tight mobile-cards sticky-first">
            <thead>
              <tr>
                {columns.map((c) => (
                  <ColumnFilterHeader
                    key={c.key}
                    label={c.label}
                    numeric={NUMERIC.includes(c.key)}
                    spec={specFor(c.key, applyFilters(base, filters, c.key))}
                    value={filters[c.key]}
                    onChange={(v) => setFilter(c.key, v)}
                    sortDir={sort.key === c.key ? sort.dir : null}
                    onSort={(dir) => setSort({ key: c.key, dir })}
                  />
                ))}
                {canEdit && <th className="row-actions" aria-label="Действия" />}
              </tr>
            </thead>
            <tbody>
              {shown.map((o) => {
                const finished = o.status === "CLOSED" || o.status === "CANCELLED" || o.status === "REJECTED";
                const price = priceOf(o);
                return (
                  <tr key={o.id} className="click" onClick={() => router.push(`/orders/${o.id}`)}>
                    <td data-label="Заказ">
                      <Link href={`/orders/${o.id}`} className="row-link" onClick={(e) => e.stopPropagation()} style={{ fontWeight: 600 }}>
                        {o.orderNumber}
                      </Link>
                    </td>
                    <td data-label="Дата" className="small">{dateOf(o)}</td>
                    <td data-label="Клиент">
                      {o.client.name}
                      {o.legalEntity.name.trim().toLowerCase() !== o.client.name.trim().toLowerCase() && <div className="small">{o.legalEntity.name}</div>}
                    </td>
                    <td data-label="Сумма" className="num">
                      <strong>{formatMoney(amountOf(o))}</strong>
                    </td>
                    <td data-label="Состояние">
                      <StatusBadge tone={ORDER_STATUS_TONES[o.status]}>{ORDER_STATUS_LABELS[o.status]}</StatusBadge>
                    </td>
                    <td data-label="Тонн" className="num">{formatQuantity(tonnesOf(o))}</td>
                    <td data-label="Марка">{textOf(o, "grade")}</td>
                    <td data-label="Упаковка">{o.packaging ? PACKAGING_LABELS[o.packaging] : <span className="small">—</span>}</td>
                    <td data-label="Машина">{o.vehicleNumber ?? <span className="small">—</span>}</td>
                    <td data-label="Цена за т" className="num">
                      {new Set(o.items.map((i) => Number(i.price))).size > 1 ? (
                        <span className="small" title={`в среднем ${formatMoney(Math.round(price))} за т`}>разные</span>
                      ) : price ? (
                        formatMoney(Math.round(price))
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="Менеджер">{o.assignedManager.fullName}</td>
                    {canEdit && (
                      <td data-label="" className="num row-actions">
                        {!finished && (
                          <button
                            type="button"
                            className="btn sm ghost icon"
                            title="Изменить"
                            aria-label={`Изменить заказ ${o.orderNumber}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setNote(null);
                              setEditing(o);
                            }}
                          >
                            <Pencil size={18} strokeWidth={1.8} aria-hidden />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {orders && shown.length === 0 && (
                <tr>
                  <td colSpan={columns.length + (canEdit ? 1 : 0)} className="small">
                    {orders.length === 0 ? "Заказов пока нет — создайте первый кнопкой «Новый заказ»." : "Под выбранные фильтры заказов нет."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > 0 && (
          <div className="panel-foot">
            <strong>
              Итого по {plural(rows.length, ["заказу", "заказам", "заказам"])}: {formatQuantity(totalTonnes)} т · {formatMoney(totalAmount)}
            </strong>
            <span className="app-spacer" />
            <span className="small">
              Показано {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, rows.length)} из {rows.length}
            </span>
            {pageCount > 1 && (
              <>
                <button type="button" className="btn sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} aria-label="Предыдущая страница">
                  ‹ Назад
                </button>
                <button type="button" className="btn sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} aria-label="Следующая страница">
                  Вперёд ›
                </button>
              </>
            )}
          </div>
        )}
      </section>

      {editing && (
        <EditOrderDialog
          order={editing}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            setNote(message);
            load();
          }}
        />
      )}
    </main>
  );
}
