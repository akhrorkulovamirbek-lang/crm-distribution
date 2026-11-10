"use client";

import { useEffect, useRef, useState } from "react";
import { Filter } from "lucide-react";

/** What a column header's dropdown offers — like Excel's autofilter:
 * - values: the column's distinct values with checkboxes (and a search for long lists);
 * - range: "от … до" for money and amounts;
 * - choice: a few ready answers ("Должен", "Предоплата"…).
 * Every kind also sorts the table by the column. */
export type ColumnFilterSpec =
  | { kind: "values"; options: { value: string; label: string; count: number }[] }
  | { kind: "range" }
  | { kind: "choice"; options: { value: string; label: string }[] };

export type ColumnFilterValue = { values?: string[]; min?: string; max?: string; choice?: string };

export const isFilterActive = (v: ColumnFilterValue | undefined) =>
  Boolean(v && ((v.values && v.values.length) || (v.min ?? "").trim() || (v.max ?? "").trim() || v.choice));

export function ColumnFilterHeader({
  label,
  numeric,
  spec,
  value,
  onChange,
  sortDir,
  onSort,
}: {
  label: string;
  numeric?: boolean;
  spec: ColumnFilterSpec | null;
  value: ColumnFilterValue | undefined;
  onChange: (v: ColumnFilterValue | undefined) => void;
  /** 1 / -1 when the table is sorted by this column */
  sortDir: 1 | -1 | null;
  onSort: (dir: 1 | -1) => void;
}) {
  const [open, setOpen] = useState(false);
  // where the dropdown goes: fixed to the window, so the table's own clipping can't cut it off
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [search, setSearch] = useState("");
  const ref = useRef<HTMLTableCellElement>(null);
  const active = isFilterActive(value);

  // close on a click anywhere else or on Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onScroll = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return; // the list's own scroll
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const selected = new Set(value?.values ?? []);
  const toggleValue = (v: string) => {
    const next = new Set(selected);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    onChange(next.size ? { values: [...next] } : undefined);
  };

  return (
    <th ref={ref} className={numeric ? "num col-filter" : "col-filter"} aria-sort={sortDir ? (sortDir === 1 ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        className={`col-filter-btn${active ? " on" : ""}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const width = 260;
          setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(numeric ? r.right - width : r.left, window.innerWidth - width - 8)) });
          setOpen((o) => !o);
        }}
        aria-expanded={open}
      >
        {label}
        {sortDir && <span aria-hidden>{sortDir === 1 ? " ↑" : " ↓"}</span>}
        <Filter size={13} aria-hidden className="col-filter-icon" />
      </button>

      {open && pos && (
        <div className="col-filter-pop" style={{ top: pos.top, left: pos.left }} role="dialog" aria-label={`Фильтр: ${label}`}>
          <div className="col-filter-sort">
            <button type="button" className={`btn sm${sortDir === 1 ? " pri" : ""}`} onClick={() => onSort(1)}>
              {numeric ? "По возрастанию" : "А → Я"}
            </button>
            <button type="button" className={`btn sm${sortDir === -1 ? " pri" : ""}`} onClick={() => onSort(-1)}>
              {numeric ? "По убыванию" : "Я → А"}
            </button>
          </div>

          {spec?.kind === "values" && (
            <>
              {spec.options.length > 8 && (
                <input className="input" placeholder="Найти..." value={search} onChange={(e) => setSearch(e.target.value)} autoFocus style={{ height: 34, marginBottom: 6 }} />
              )}
              <div className="col-filter-list">
                {spec.options
                  .filter((o) => !search.trim() || o.label.toLowerCase().includes(search.trim().toLowerCase()))
                  .map((o) => (
                    <label key={o.value} className="col-filter-option">
                      <input type="checkbox" checked={selected.has(o.value)} onChange={() => toggleValue(o.value)} />
                      <span>{o.label}</span>
                      <span className="small">{o.count}</span>
                    </label>
                  ))}
                {spec.options.length === 0 && <span className="small">Нет значений</span>}
              </div>
            </>
          )}

          {spec?.kind === "range" && (
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input"
                inputMode="decimal"
                placeholder="от"
                value={value?.min ?? ""}
                onChange={(e) => onChange({ ...value, min: e.target.value })}
                autoFocus
                style={{ height: 34 }}
              />
              <input
                className="input"
                inputMode="decimal"
                placeholder="до"
                value={value?.max ?? ""}
                onChange={(e) => onChange({ ...value, max: e.target.value })}
                style={{ height: 34 }}
              />
            </div>
          )}

          {spec?.kind === "choice" && (
            <div className="col-filter-list">
              {spec.options.map((o) => (
                <label key={o.value} className="col-filter-option">
                  <input type="radio" checked={value?.choice === o.value} onChange={() => onChange({ choice: o.value })} />
                  <span>{o.label}</span>
                </label>
              ))}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 10 }}>
            <button type="button" className="btn sm ghost" onClick={() => onChange(undefined)} disabled={!active}>
              Сбросить
            </button>
            <button type="button" className="btn sm" onClick={() => setOpen(false)}>
              Готово
            </button>
          </div>
        </div>
      )}
    </th>
  );
}
