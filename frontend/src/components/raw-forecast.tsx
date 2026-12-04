"use client";

import Link from "next/link";
import type { RawForecastRow, RawForecastStatus } from "@/lib/api-client";
import { formatQuantity, plural, unitShort } from "@/lib/format";
import { StatusBadge } from "@/components/status-badge";
import type { BadgeTone } from "@/components/status-badge";

export const FORECAST_STATUS: Record<RawForecastStatus, { label: string; tone: BadgeTone }> = {
  OUT: { label: "Закончилось", tone: "danger" },
  ORDER_NOW: { label: "Заказать сейчас", tone: "danger" },
  ORDER_SOON: { label: "Скоро заказывать", tone: "warning" },
  OK: { label: "Хватает", tone: "success" },
  NO_DATA: { label: "Нет данных о расходе", tone: "neutral" },
};

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });

export const daysText = (days: number) => plural(days, ["день", "дня", "дней"]);

/** Таблица «Прогноз для закупа» — сначала то, что пора заказывать. */
export function RawForecastTable({ rows }: { rows: RawForecastRow[] }) {
  const order: RawForecastStatus[] = ["OUT", "ORDER_NOW", "ORDER_SOON", "OK", "NO_DATA"];
  const sorted = [...rows].sort(
    (a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity),
  );
  return (
    <table className="tight">
      <thead>
        <tr>
          <th>Сырьё</th>
          <th className="num">Остаток</th>
          <th className="num">Расход в день</th>
          <th className="num">Хватит на</th>
          <th>Закончится</th>
          <th className="num">Срок поставки</th>
          <th>Заказать до</th>
          <th>Состояние</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => (
          <tr key={r.product.id}>
            <td>
              <Link href={`/products/${r.product.id}`} className="row-link" style={{ fontWeight: 600 }}>
                {r.product.name}
              </Link>
              {r.dailyUsage != null && (
                <div className="small">
                  среднее за {daysText(r.periodDays)}: {formatQuantity(r.totalUsed)} {unitShort(r.product.unit)}
                </div>
              )}
            </td>
            <td className="num">
              {formatQuantity(r.onHand)} <span className="small">{unitShort(r.product.unit)}</span>
            </td>
            <td className="num">{r.dailyUsage != null ? `${formatQuantity(r.dailyUsage)} ${unitShort(r.product.unit)}` : "—"}</td>
            <td className="num" style={{ fontWeight: 700 }}>
              {r.daysLeft != null ? daysText(r.daysLeft) : "—"}
            </td>
            <td>{r.runOutAt ? `≈ ${shortDate(r.runOutAt)}` : "—"}</td>
            <td className="num">{r.leadTimeDays != null ? daysText(r.leadTimeDays) : <span className="small">не задан</span>}</td>
            <td style={{ fontWeight: r.status === "ORDER_NOW" || r.status === "ORDER_SOON" ? 700 : 400 }}>
              {r.orderByAt ? (r.status === "ORDER_NOW" ? "уже пора" : shortDate(r.orderByAt)) : "—"}
            </td>
            <td>
              <StatusBadge tone={FORECAST_STATUS[r.status].tone}>{FORECAST_STATUS[r.status].label}</StatusBadge>
            </td>
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={8} className="small">
              Сырьё не заведено — добавьте его в «Товарах» с видом «Сырьё».
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}
