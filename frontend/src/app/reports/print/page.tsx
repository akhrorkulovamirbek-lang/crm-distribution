"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ReportColumnType, type ReportResult, type ReportValue } from "@/lib/api-client";
import { formatDateTime, formatDay, formatMoney, formatQuantity } from "@/lib/format";

function formatCell(value: ReportValue | undefined, type: ReportColumnType): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") return type === "money" ? formatMoney(value) : formatQuantity(value);
  if (type === "date") return formatDay(value);
  if (type === "datetime") return formatDateTime(value);
  return value;
}

const isNumeric = (type: ReportColumnType) => type === "number" || type === "money";

export default function ReportPrintPage() {
  return (
    <Suspense fallback={<p style={{ padding: 32 }}>Загрузка...</p>}>
      <ReportPrint />
    </Suspense>
  );
}

/** Any report as a printed document — letterhead, facts, the table, totals — to hand to a
 * client or save as PDF. Same parameters as the Отчёты screen, passed in the address. */
function ReportPrint() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const key = params.get("report") ?? "";
  const query = {
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
    groupBy: params.get("groupBy") ?? undefined,
    clientId: params.get("clientId") ?? undefined,
    supplierId: params.get("supplierId") ?? undefined,
  };
  const queryKey = JSON.stringify(query);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printedAt] = useState(() => formatDateTime(new Date().toISOString()));

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken || !key) return;
    api
      .runReport(accessToken, key, JSON.parse(queryKey))
      .then(setResult)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось построить отчёт"));
  }, [accessToken, key, queryKey]);

  if (error) return <p style={{ padding: 32 }}>{error}</p>;
  if (!result) return <p style={{ padding: 32 }}>Загрузка...</p>;

  const backHref = query.clientId ? `/clients/${query.clientId}` : query.supplierId ? "/suppliers" : "/reports";

  return (
    <div className="print-wrap" style={{ maxWidth: result.columns.length > 7 ? 1120 : 900 }}>
      <div className="print-actions no-print">
        <Link href={backHref} className="btn">
          ← Назад
        </Link>
        <button onClick={() => window.print()} className="btn pri">
          Печать / сохранить в PDF
        </button>
      </div>

      <article className="print-sheet">
        <header className="doc-head">
          <div>
            <h1>{result.title}</h1>
            <div className="doc-date">
              {result.period ? `Период: ${formatDay(result.period.from)} — ${formatDay(result.period.to)}` : `По состоянию на ${printedAt}`}
            </div>
          </div>
          <div className="doc-seller">
            <span className="doc-label">Поставщик</span>
            {result.organizationName}
          </div>
        </header>

        {result.summary && result.summary.length > 0 && (
          <section className="doc-facts-grid">
            {result.summary.map((fact) => (
              <div key={fact.label}>
                <span className="doc-label">{fact.label}</span>
                <strong>{fact.value}</strong>
              </div>
            ))}
          </section>
        )}

        <table className="doc-lines">
          <thead>
            <tr>
              {result.columns.map((c) => (
                <th key={c.key} className={isNumeric(c.type) ? "r" : undefined}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, index) => {
              const isSubtotal = Object.values(row).some((v) => typeof v === "string" && v.startsWith("Итого"));
              return (
                <tr key={index} className={isSubtotal ? "sub" : undefined}>
                  {result.columns.map((c) => (
                    <td key={c.key} className={isNumeric(c.type) ? "r" : undefined}>
                      {formatCell(row[c.key], c.type)}
                    </td>
                  ))}
                </tr>
              );
            })}
            {result.rows.length === 0 && (
              <tr>
                <td colSpan={result.columns.length}>Нет данных за выбранный период</td>
              </tr>
            )}
          </tbody>
          {result.totals && result.rows.length > 0 && (
            <tfoot>
              <tr>
                {result.columns.map((c) => (
                  <td key={c.key} className={isNumeric(c.type) ? "r" : undefined}>
                    {formatCell(result.totals?.[c.key], typeof result.totals?.[c.key] === "string" ? "text" : c.type)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>

        <div className="doc-signs">
          <div>
            <span className="doc-label">Ответственный</span>
            <span className="doc-line" />
            <small>подпись, Ф.И.О.</small>
          </div>
          <div />
        </div>

        <div className="doc-foot">
          <span>{result.organizationName}</span>
          <span>Сформирован {printedAt}</span>
        </div>
      </article>
    </div>
  );
}
