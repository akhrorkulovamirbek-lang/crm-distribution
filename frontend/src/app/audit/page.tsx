"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type AuditLogRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { formatDateTime } from "@/lib/format";
import { cellStyle, inputStyle, labelStyle } from "@/lib/ui-styles";

const RESOURCE_LABELS: Record<string, string> = {
  User: "Пользователь",
  Role: "Роль",
  Client: "Клиент",
  LegalEntity: "Юрлицо",
  Outlet: "Торговая точка",
  Product: "Товар",
  ProductPrice: "Цена товара",
  Warehouse: "Склад",
  StockMovement: "Движение по складу",
  Order: "Заказ",
  Approval: "Согласование",
  CreditLimit: "Кредитный лимит",
  Shipment: "Отгрузка",
  Payment: "Оплата",
  FinancialTransaction: "Финансовая операция",
  BonusTransaction: "Бонусная операция",
  Import: "Импорт",
  Export: "Экспорт",
  StoredFile: "Файл",
};

const ACTION_LABELS: Record<string, string> = {
  CREATE: "Создание",
  UPDATE: "Изменение",
  ARCHIVE: "Архивирование",
  CONFIRM: "Подтверждение",
  CANCEL: "Отмена",
  REJECT: "Отклонение",
  SUBMIT_APPROVAL: "Отправка на согласование",
  APPROVED: "Одобрено",
  REJECTED: "Отклонено",
  IMPORT: "Импорт",
  EXPORT: "Экспорт",
  INITIAL: "Начальный остаток",
  RECEIPT: "Приход",
  ADJUSTMENT: "Корректировка",
  WRITE_OFF: "Списание",
  PRODUCTION_USE: "Расход на производство",
};

const SHOWN = 200;

export default function AuditPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();

  const [entries, setEntries] = useState<AuditLogRecord[]>([]);
  const [resource, setResource] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken) return;
    api
      .listAuditLog(accessToken, { resource: resource || undefined, limit: SHOWN })
      .then((list) => {
        setEntries(list);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, resource]);

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  return (
    <main style={{ padding: 32, maxWidth: 1080, margin: "0 auto" }}>
      <AppHeader title="История действий" />

      <div style={{ display: "flex", gap: 16, alignItems: "flex-end", marginBottom: 16, flexWrap: "wrap" }}>
        <label style={labelStyle}>
          Объект
          <select value={resource} onChange={(e) => setResource(e.target.value)} style={inputStyle}>
            <option value="">Все</option>
            {Object.entries(RESOURCE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <p style={{ fontSize: 13, opacity: 0.7 }}>
          Последние {SHOWN} записей. Записи нельзя изменить или удалить. Полную историю можно выгрузить в «Импорт / Экспорт».
        </p>
      </div>

      {error && <p style={{ color: "var(--danger)" }}>{error}</p>}

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
              <th style={cellStyle}>Дата</th>
              <th style={cellStyle}>Пользователь</th>
              <th style={cellStyle}>Действие</th>
              <th style={cellStyle}>Объект</th>
              <th style={cellStyle}>ID объекта</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={{ ...cellStyle, whiteSpace: "nowrap" }}>{formatDateTime(entry.createdAt)}</td>
                <td style={cellStyle}>{entry.user ? `${entry.user.fullName} (${entry.user.login})` : "—"}</td>
                <td style={cellStyle}>{ACTION_LABELS[entry.action] ?? entry.action}</td>
                <td style={cellStyle}>{RESOURCE_LABELS[entry.resource] ?? entry.resource}</td>
                <td style={{ ...cellStyle, fontSize: 12, opacity: 0.7 }}>{entry.resourceId ?? "—"}</td>
              </tr>
            ))}
            {entries.length === 0 && !error && (
              <tr>
                <td style={cellStyle} colSpan={5}>
                  Записей нет
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </main>
  );
}
