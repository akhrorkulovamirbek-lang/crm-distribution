"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  api,
  ApiError,
  saveFile,
  type ClientRecord,
  type FileFormat,
  type ReportColumnType,
  type ReportListEntry,
  type ReportResult,
  type ReportValue,
} from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { formatDateTime, formatDay, formatMoney, formatQuantity } from "@/lib/format";
import Link from "next/link";

function formatCell(value: ReportValue | undefined, type: ReportColumnType): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") return type === "money" ? formatMoney(value) : formatQuantity(value);
  if (type === "date") return formatDay(value);
  if (type === "datetime") return formatDateTime(value);
  return value;
}

const isNumeric = (type: ReportColumnType) => type === "number" || type === "money";

export default function ReportsPage() {
  return (
    <Suspense fallback={<p style={{ padding: 32 }}>Загрузка...</p>}>
      <ReportsContent />
    </Suspense>
  );
}

function ReportsContent() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();
  // ?report=client-history&clientId=… — opened from a client's card
  const searchParams = useSearchParams();

  const [reports, setReports] = useState<ReportListEntry[]>([]);
  const [reportKey, setReportKey] = useState(searchParams.get("report") ?? "");
  const [clientId, setClientId] = useState(searchParams.get("clientId") ?? "");
  const [clients, setClients] = useState<ClientRecord[]>([]);
  // "" = not chosen: the server then applies its default period (this month to date) and the
  // inputs show whatever period came back. Keeps "today" out of render — the server owns it.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [groupBy, setGroupBy] = useState("day");

  const [result, setResult] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<FileFormat | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken) return;
    api
      .listReports(accessToken)
      .then((list) => {
        setReports(list);
        setReportKey((current) => current || (list[0]?.key ?? ""));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  const report = reports.find((r) => r.key === reportKey);
  const usesPeriod = report?.usesPeriod ?? false;
  const usesDay = report?.usesDay ?? false;
  const usesClient = report?.usesClient ?? false;
  const activeClientId = usesClient ? clientId : "";
  const hasGroupBy = Boolean(report?.groupByOptions);

  // Only the parameters this report actually takes — so changing the dates while looking at
  // "Остатки" (which has no period) doesn't refetch it.
  const activeFrom = usesPeriod ? from : "";
  const activeTo = usesPeriod || usesDay ? to : "";
  const activeGroupBy = hasGroupBy ? groupBy : "";

  useEffect(() => {
    if (!accessToken || !reportKey) return;
    let cancelled = false;
    api
      .runReport(accessToken, reportKey, { from: activeFrom, to: activeTo, groupBy: activeGroupBy, clientId: activeClientId })
      .then((next) => {
        if (cancelled) return;
        setResult(next);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setResult(null);
        setError(err instanceof ApiError ? err.message : "Не удалось построить отчёт");
      });
    return () => {
      cancelled = true; // a slower, older request must not overwrite a newer report
    };
  }, [accessToken, reportKey, activeFrom, activeTo, activeGroupBy, activeClientId]);

  useEffect(() => {
    if (!accessToken || !usesClient) return;
    api.listClients(accessToken).then(setClients).catch(() => undefined);
  }, [accessToken, usesClient]);

  function handleDownload(format: FileFormat) {
    if (!accessToken || !reportKey) return;
    setDownloading(format);
    api
      .downloadReport(accessToken, reportKey, { from: activeFrom, to: activeTo, groupBy: activeGroupBy, clientId: activeClientId }, format)
      .then(saveFile)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось скачать файл"))
      .finally(() => setDownloading(null));
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const shownFrom = from || result?.period?.from || "";
  const shownTo = to || result?.period?.to || "";

  const groups = [...new Set(reports.map((r) => r.group))];
  // Shown only when it belongs to the report selected now (not the previous one, mid-switch).
  const shown = result?.key === reportKey ? result : null;

  const printQuery = new URLSearchParams(
    Object.entries({ report: reportKey, from: activeFrom, to: activeTo, groupBy: activeGroupBy, clientId: activeClientId }).filter(([, v]) => v),
  ).toString();

  return (
    <main>
      <AppHeader title="Отчёты" hint="Выберите отчёт и период — таблица построится сразу. Её можно скачать в Excel или распечатать." />

      <section className="card" style={{ marginBottom: 20 }}>
        <div style={{ display: "flex", gap: 14, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="field" style={{ flex: "1 1 280px", minWidth: 260 }}>
            <span className="lbl">Отчёт</span>
            <select className="select" value={reportKey} onChange={(e) => setReportKey(e.target.value)} style={{ width: "100%" }}>
              {groups.map((group) => (
                <optgroup key={group} label={group}>
                  {reports
                    .filter((r) => r.group === group)
                    .map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.title}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          {report?.groupByOptions && (
            <label className="field" style={{ flex: "0 1 190px" }}>
              <span className="lbl">Группировать</span>
              <select className="select" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                {report.groupByOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {usesClient && (
            <label className="field" style={{ flex: "1 1 220px" }}>
              <span className="lbl">Клиент</span>
              <select className="select" value={clientId} onChange={(e) => setClientId(e.target.value)} style={{ width: "100%" }}>
                <option value="">Выберите клиента</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {usesDay && (
            <label className="field" style={{ flex: "0 1 180px" }}>
              <span className="lbl">На дату</span>
              <input className="input" type="date" value={shownTo} onChange={(e) => setTo(e.target.value)} />
            </label>
          )}
          {usesPeriod && (
            <>
              <label className="field" style={{ flex: "0 1 170px" }}>
                <span className="lbl">С</span>
                <input
                  className="input"
                  type="date"
                  value={shownFrom}
                  max={shownTo}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    if (!to) setTo(shownTo); // pin the other end too, so it stops following the default
                  }}
                />
              </label>
              <label className="field" style={{ flex: "0 1 170px" }}>
                <span className="lbl">По</span>
                <input
                  className="input"
                  type="date"
                  value={shownTo}
                  min={shownFrom}
                  onChange={(e) => {
                    setTo(e.target.value);
                    if (!from) setFrom(shownFrom);
                  }}
                />
              </label>
            </>
          )}
          <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
            {!usesDay && (
              <Link href={`/reports/print?${printQuery}`} className={`btn${!shown || !shown.rows.length ? " disabled" : ""}`} aria-disabled={!shown || !shown.rows.length}>
                Печать / PDF
              </Link>
            )}
            <button onClick={() => handleDownload("xlsx")} disabled={!shown || downloading !== null} className="btn">
              {downloading === "xlsx" ? "Готовим..." : "Скачать Excel"}
            </button>
            {!usesDay && (
              <button onClick={() => handleDownload("csv")} disabled={!shown || downloading !== null} className="btn ghost">
                {downloading === "csv" ? "..." : "CSV"}
              </button>
            )}
          </div>
        </div>
      </section>

      {error && <p className="neg">{error}</p>}
      {reports.length === 0 && !error && <p className="small">Нет отчётов, доступных с вашими правами.</p>}

      {shown && (
        <>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "baseline", marginBottom: 14 }}>
            <span className="small">
              {shown.period ? `Период: ${formatDay(shown.period.from)} — ${formatDay(shown.period.to)}` : "По состоянию на сейчас"} · строк: {shown.rows.length}
            </span>
          </div>
          {shown.summary && shown.summary.length > 0 && (
            <div className="kpis" style={{ marginBottom: 18 }}>
              {shown.summary.map((fact) => (
                <div key={fact.label} className="card" style={{ padding: 16 }}>
                  <div className="small">{fact.label}</div>
                  <div style={{ fontWeight: 600, fontSize: 17, marginTop: 4, overflowWrap: "anywhere" }}>{fact.value}</div>
                </div>
              ))}
            </div>
          )}
          {usesDay && (
            <p className="small" style={{ marginBottom: 12 }}>
              На экране — сводка по клиентам. В Excel три листа: сводка с разбивкой по дням месяца, реестр всех отгрузок за месяц и незакрытые заказы.
            </p>
          )}
          <div style={{ overflowX: "auto" }}>
            <table className="tight">
              <thead>
                <tr>
                  {shown.columns.map((c) => (
                    <th key={c.key} className={isNumeric(c.type) ? "num" : undefined}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.rows.map((row, index) => {
                  // region subtotals ("Итого Ташкент") inside the table
                  const isSubtotal = Object.values(row).some((v) => typeof v === "string" && v.startsWith("Итого"));
                  return (
                    <tr key={index} style={isSubtotal ? { fontWeight: 600, background: "var(--surface-2)" } : undefined}>
                      {shown.columns.map((c) => (
                        <td key={c.key} className={isNumeric(c.type) ? "num" : undefined}>
                          {formatCell(row[c.key], c.type)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {shown.rows.length === 0 && (
                  <tr>
                    <td colSpan={shown.columns.length} className="small">
                      {usesClient && !clientId ? "Выберите клиента" : "Нет данных за выбранный период"}
                    </td>
                  </tr>
                )}
              </tbody>
              {shown.totals && shown.rows.length > 0 && (
                <tfoot>
                  <tr style={{ fontWeight: 700 }}>
                    {shown.columns.map((c) => (
                      <td key={c.key} className={isNumeric(c.type) ? "num" : undefined} style={{ borderTop: "2px solid var(--border-strong)" }}>
                        {/* a totals cell may hold a caption ("Итого") in a date/number column */}
                        {formatCell(shown.totals?.[c.key], typeof shown.totals?.[c.key] === "string" ? "text" : c.type)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
    </main>
  );
}
