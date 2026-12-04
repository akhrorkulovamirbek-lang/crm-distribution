"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, saveFile, type ReportParams, type ReportResult } from "@/lib/api-client";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";

type Preset = "month" | "prev" | "all" | "custom";

const pad = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function rangeOf(preset: Preset, custom: { from: string; to: string }): { from?: string; to?: string } {
  const now = new Date();
  if (preset === "month") return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(now) };
  if (preset === "prev") return { from: day(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: day(new Date(now.getFullYear(), now.getMonth(), 0)) };
  if (preset === "custom") return { from: custom.from || undefined, to: custom.to || undefined };
  return {};
}

/** «Отчёт по клиенту / поставщику»: everything in date order — what was taken or received
 * (grade, packaging, tonnes, truck, price) and what was paid — with the debt after every line.
 * The same report as in Отчёты and in its Excel file. */
export function CounterpartyStatement({
  reportKey,
  params,
  title,
  bare = false,
}: {
  reportKey: "client-statement" | "supplier-statement";
  params: ReportParams;
  title: string;
  /** inside another card — no card of its own */
  bare?: boolean;
}) {
  const { accessToken } = useAuth();
  const [preset, setPreset] = useState<Preset>("month");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [result, setResult] = useState<{ key: string; data: ReportResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  const query: ReportParams = { ...params, ...rangeOf(preset, custom) };
  const queryKey = JSON.stringify(query);

  useEffect(() => {
    if (!accessToken) return;
    api
      .runReport(accessToken, reportKey, JSON.parse(queryKey))
      .then((data) => {
        setError(null);
        setResult({ key: queryKey, data });
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось построить отчёт"));
  }, [accessToken, reportKey, queryKey]);

  function download() {
    if (!accessToken) return;
    setIsDownloading(true);
    api
      .downloadReport(accessToken, reportKey, query, "xlsx")
      .then(saveFile)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось скачать файл"))
      .finally(() => setIsDownloading(false));
  }

  const data = result?.key === queryKey ? result.data : null;
  const rows = data?.rows ?? [];
  const printHref = `/reports/print?${new URLSearchParams({ report: reportKey, ...Object.fromEntries(Object.entries(query).filter(([, v]) => v)) } as Record<string, string>).toString()}`;

  function cell(key: string, type: string, value: unknown) {
    if (value === null || value === undefined || value === "") return <span className="small">—</span>;
    if (type === "datetime") return formatDateTime(String(value));
    if (type === "money") {
      const n = Number(value);
      if (key === "balance") return <span className={n > 0 ? "neg" : undefined}>{formatMoney(Math.abs(n))}{n < 0 ? " пред." : ""}</span>;
      return formatMoney(n);
    }
    if (type === "number") return formatQuantity(Number(value));
    return String(value);
  }

  return (
    <section className={bare ? undefined : "card"} style={{ marginBottom: bare ? 0 : 32 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <h2>{title}</h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href={printHref} className={`btn sm ghost${rows.length === 0 ? " disabled" : ""}`}>
            Печать
          </Link>
          <button type="button" onClick={download} disabled={isDownloading || rows.length === 0} className="btn sm">
            {isDownloading ? "Готовим..." : "Скачать Excel"}
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <div className="segmented" role="group" aria-label="Период">
          {(
            [
              ["month", "Этот месяц"],
              ["prev", "Прошлый месяц"],
              ["all", "Всё время"],
              ["custom", "Даты"],
            ] as [Preset, string][]
          ).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={preset === value} onClick={() => setPreset(value)}>
              {label}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <>
            <input className="input" type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} aria-label="С" style={{ width: 160 }} />
            <span className="small">—</span>
            <input className="input" type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} aria-label="По" style={{ width: 160 }} />
          </>
        )}
      </div>

      {data?.summary && data.summary.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 28px", marginBottom: 14 }}>
          {data.summary.map((s) => (
            <div key={s.label}>
              <div className="small">{s.label}</div>
              <div style={{ fontWeight: 600 }}>{s.value}</div>
            </div>
          ))}
        </div>
      )}

      {error && <p className="neg">{error}</p>}
      {!data && !error && <p className="small">Загрузка...</p>}
      {data && rows.length === 0 && <p className="small">За этот период ничего не было.</p>}

      {data && rows.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table className="tight statement">
            <thead>
              <tr>
                {data.columns.map((c) => (
                  <th key={c.key} className={c.type === "money" || c.type === "number" ? "num" : undefined}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className={String(r.event).startsWith("Оплата") ? "statement-pay" : undefined}>
                  {data.columns.map((c) => (
                    <td key={c.key} className={c.type === "money" || c.type === "number" ? "num" : undefined} style={c.key === "balance" ? { fontWeight: 600 } : undefined}>
                      {cell(c.key, c.type, r[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {data.totals && (
              <tfoot>
                <tr>
                  {data.columns.map((c) => (
                    <td key={c.key} className={c.type === "money" || c.type === "number" ? "num" : undefined} style={{ fontWeight: 600 }}>
                      {data.totals![c.key] !== undefined && data.totals![c.key] !== null ? cell(c.key, c.key === "event" ? "text" : c.type, data.totals![c.key]) : ""}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </section>
  );
}
