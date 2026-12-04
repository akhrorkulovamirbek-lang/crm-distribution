"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, saveFile, type ReportResult } from "@/lib/api-client";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";

const RECENT_ROWS = 10;

/** The client's purchase history right in their card: the same "История покупок клиента" report
 * (so the card and Отчёты can never disagree), with its Excel download. */
export function ClientPurchaseHistory({ clientId }: { clientId: string }) {
  const { accessToken } = useAuth();
  const [result, setResult] = useState<{ clientId: string; data: ReportResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  // the latest few at a glance; the rest one click away
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!accessToken) return;
    api
      .runReport(accessToken, "client-history", { clientId })
      .then((data) => setResult({ clientId, data }))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось загрузить историю"));
  }, [accessToken, clientId]);

  function download() {
    if (!accessToken) return;
    setIsDownloading(true);
    api
      .downloadReport(accessToken, "client-history", { clientId }, "xlsx")
      .then(saveFile)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось скачать файл"))
      .finally(() => setIsDownloading(false));
  }

  const data = result?.clientId === clientId ? result.data : null;
  const rows = data?.rows ?? [];
  const tonnes = Number(data?.totals?.tonnes ?? 0);
  const amount = Number(data?.totals?.amount ?? 0);

  return (
    <section className="card" style={{ marginBottom: 32 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
        <div>
          <h2>История покупок</h2>
          {data && rows.length > 0 && (
            <div className="small">
              Отгрузок: {rows.length} · всего <strong>{formatQuantity(tonnes)} т</strong> на <strong>{formatMoney(amount)}</strong>
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Link href={`/reports?report=client-history&clientId=${clientId}`} className="btn sm ghost">
            Выбрать период
          </Link>
          <Link href={`/reports/print?report=client-history&clientId=${clientId}`} className={`btn sm${rows.length === 0 ? " disabled" : ""}`}>
            Печать / PDF
          </Link>
          <button type="button" onClick={download} disabled={isDownloading || rows.length === 0} className="btn sm">
            {isDownloading ? "Готовим..." : "Скачать Excel"}
          </button>
        </div>
      </div>

      {error && <p className="neg">{error}</p>}
      {!data && !error && <p className="small">Загрузка...</p>}
      {data && rows.length === 0 && <p className="small">Клиент ещё ничего не забирал.</p>}

      {rows.length > 0 && (
        <table className="tight">
          <thead>
            <tr>
              <th>Дата</th>
              <th>Марка</th>
              <th>Навал / мешок</th>
              <th className="num">Тоннаж</th>
              <th>Машина</th>
              <th className="num">Цена за тонну</th>
              <th className="num">Сумма</th>
              <th>Накладная</th>
            </tr>
          </thead>
          <tbody>
            {(showAll ? rows : rows.slice(0, RECENT_ROWS)).map((r, i) => (
              <tr key={`${r.waybill}-${i}`}>
                <td>{formatDateTime(String(r.shippedAt))}</td>
                <td>{r.grade}</td>
                <td>{r.packaging || "—"}</td>
                <td className="num">{formatQuantity(Number(r.tonnes))} т</td>
                <td>{r.vehicle || "—"}</td>
                <td className="num">{formatMoney(Number(r.pricePerTonne))}</td>
                <td className="num">
                  <strong>{formatMoney(Number(r.amount))}</strong>
                </td>
                <td className="small">{r.waybill}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>
                <strong>Итого</strong>
              </td>
              <td className="num">
                <strong>{formatQuantity(tonnes)} т</strong>
              </td>
              <td colSpan={2} />
              <td className="num">
                <strong>{formatMoney(amount)}</strong>
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      )}
      {rows.length > RECENT_ROWS && (
        <button type="button" className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Показать только последние" : `Показать все отгрузки (${rows.length})`}
        </button>
      )}
    </section>
  );
}
