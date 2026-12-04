"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ClientPricePeriod } from "@/lib/api-client";
import { ColumnFilterHeader, isFilterActive, type ColumnFilterSpec, type ColumnFilterValue } from "@/components/column-filter";
import { PriceDialog } from "@/components/client-actions";
import { formatMoney, unitShort } from "@/lib/format";

type ColKey = "client" | "product" | "price" | "from" | "to" | "state";
type Filters = Partial<Record<ColKey, ColumnFilterValue>>;

const STATE_LABELS: Record<ClientPricePeriod["state"], string> = { active: "Действует", future: "Начнётся", past: "Закончилась" };
const dd = (d: string) => d.split("-").reverse().join(".");

function textOf(r: ClientPricePeriod, key: ColKey): string {
  if (key === "client") return r.clientName;
  if (key === "product") return r.productName;
  if (key === "from") return dd(r.from);
  if (key === "to") return r.to ? dd(r.to) : "Бессрочно";
  if (key === "state") return STATE_LABELS[r.state];
  return "";
}

function passes(r: ClientPricePeriod, key: ColKey, f: ColumnFilterValue) {
  if (f.values?.length) return f.values.includes(textOf(r, key));
  const n = (t?: string) => (t && t.trim() ? Number(t.replace(/\s/g, "").replace(",", ".")) : null);
  const min = n(f.min);
  const max = n(f.max);
  const v = r.price ?? 0;
  return (min === null || v >= min) && (max === null || v <= max);
}

const applyFilters = (rows: ClientPricePeriod[], filters: Filters, skip?: ColKey) =>
  rows.filter((r) => (Object.entries(filters) as [ColKey, ColumnFilterValue][]).every(([k, f]) => k === skip || passes(r, k, f)));

function specFor(key: ColKey, rows: ClientPricePeriod[]): ColumnFilterSpec {
  if (key === "price") return { kind: "range" };
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(textOf(r, key), (counts.get(textOf(r, key)) ?? 0) + 1);
  return { kind: "values", options: [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], "ru")).map(([value, count]) => ({ value, label: value, count })) };
}

/** Every client price by period in one table: who pays what for which product, from when to when.
 * "Новая цена на период" sets one price for many clients at once. */
export function ClientPricePeriods() {
  const { accessToken, can } = useAuth();
  const canEdit = can("products.price.edit");
  const [rows, setRows] = useState<ClientPricePeriod[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({ state: { values: ["Действует", "Начнётся"] } });
  const [sort, setSort] = useState<{ key: ColKey; dir: 1 | -1 }>({ key: "client", dir: 1 });
  const [dialog, setDialog] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listClientPricePeriods(accessToken)
      .then(setRows)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось загрузить цены"));
  }, [accessToken]);

  useEffect(load, [load]);

  async function remove(id: string) {
    if (!accessToken) return;
    try {
      await api.deleteClientPricePeriod(accessToken, id);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось удалить");
    }
  }

  function setFilter(key: ColKey, value: ColumnFilterValue | undefined) {
    setFilters((current) => {
      const next = { ...current };
      if (value && isFilterActive(value)) next[key] = value;
      else delete next[key];
      return next;
    });
  }

  const all = rows ?? [];
  const shown = [...applyFilters(all, filters)].sort((a, b) => {
    if (sort.key === "price") return sort.dir * ((a.price ?? 0) - (b.price ?? 0));
    if (sort.key === "from" || sort.key === "to") return sort.dir * (a[sort.key] ?? "9999").localeCompare(b[sort.key] ?? "9999");
    return sort.dir * textOf(a, sort.key).localeCompare(textOf(b, sort.key), "ru");
  });
  const columns: { key: ColKey; label: string; numeric?: boolean }[] = [
    { key: "client", label: "Клиент" },
    { key: "product", label: "Товар" },
    { key: "price", label: "Цена", numeric: true },
    { key: "from", label: "С" },
    { key: "to", label: "По" },
    { key: "state", label: "Сейчас" },
  ];

  return (
    <section style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
        <div>
          <h2>Цены клиентов по периодам</h2>
          <p className="small">У каждого клиента (дилера) своя цена на свой период. Заказ берёт ту, что действует в день заказа.</p>
        </div>
        {canEdit && (
          <button type="button" className="btn sm" onClick={() => setDialog(true)}>
            Новая цена на период
          </button>
        )}
      </div>
      {note && <p className="small" style={{ color: "var(--success)", marginBottom: 8 }}>{note}</p>}
      {error && <p className="neg">{error}</p>}
      <div style={{ overflowX: "auto" }}>
        <table className="tight">
          <thead>
            <tr>
              {columns.map((c) => (
                <ColumnFilterHeader
                  key={c.key}
                  label={c.label}
                  numeric={c.numeric}
                  spec={specFor(c.key, applyFilters(all, filters, c.key))}
                  value={filters[c.key]}
                  onChange={(v) => setFilter(c.key, v)}
                  sortDir={sort.key === c.key ? sort.dir : null}
                  onSort={(dir) => setSort({ key: c.key, dir })}
                />
              ))}
              <th>Комментарий</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} style={r.state === "past" ? { opacity: 0.6 } : undefined}>
                <td>
                  <Link href={`/clients/${r.clientId}`}>{r.clientName}</Link>
                </td>
                <td>
                  {r.productName}
                  <div className="small">за {unitShort(r.unit)}</div>
                </td>
                <td className="num">
                  <strong>{r.price !== null ? formatMoney(r.price) : "прайс"}</strong>
                </td>
                <td>{dd(r.from)}</td>
                <td>{r.to ? dd(r.to) : <span className="small">бессрочно</span>}</td>
                <td>{STATE_LABELS[r.state]}</td>
                <td style={{ whiteSpace: "normal" }}>{r.comment ?? ""}</td>
                {canEdit && (
                  <td className="num">
                    <button type="button" className="btn sm ghost" onClick={() => remove(r.id)} title="Удалить ошибочную запись">
                      Удалить
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {rows && shown.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1 + (canEdit ? 1 : 0)} className="small">
                  {all.length === 0 ? "Своих цен у клиентов пока нет — нажмите «Новая цена на период»." : "Под выбранные фильтры ничего нет."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {dialog && (
        <PriceDialog
          preselected={[]}
          onClose={() => setDialog(false)}
          onDone={(message) => {
            setDialog(false);
            setNote(message);
            load();
          }}
        />
      )}
    </section>
  );
}
