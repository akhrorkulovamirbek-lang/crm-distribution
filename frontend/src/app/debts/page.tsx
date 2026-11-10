"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type DebtListEntry } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { ExportButton } from "@/components/export-button";
import { cellStyle, inputStyle } from "@/lib/ui-styles";

export default function DebtsPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();

  const [debts, setDebts] = useState<DebtListEntry[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [onlyOverdue, setOnlyOverdue] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  function reload() {
    if (!accessToken) return;
    api
      .listDebts(accessToken, { onlyOverdue })
      .then(setDebts)
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }

  useEffect(reload, [accessToken, onlyOverdue]);

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  return (
    <main style={{ padding: 32, maxWidth: 960, margin: "0 auto" }}>
      <AppHeader title="Задолженность" />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14 }}>
          <input type="checkbox" checked={onlyOverdue} onChange={(e) => setOnlyOverdue(e.target.checked)} style={inputStyle} />
          Только просроченные
        </label>
        <ExportButton type="debts" filters={{ onlyOverdue }} requires={["finance.debt.view"]} />
      </div>

      {listError && <p style={{ color: "var(--danger)" }}>{listError}</p>}

      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
            <th style={cellStyle}>Клиент</th>
            <th style={cellStyle}>Юрлицо</th>
            <th style={cellStyle}>Общий долг</th>
            <th style={cellStyle}>Просрочено</th>
            <th style={cellStyle}>Дней просрочки</th>
          </tr>
        </thead>
        <tbody>
          {debts
            .filter((d) => Number(d.totalDebt) !== 0)
            .map((d) => (
              <tr key={d.legalEntityId} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={cellStyle}>
                  <Link href={`/clients/${d.legalEntity.client.id}`}>{d.legalEntity.client.name}</Link>
                </td>
                <td style={cellStyle}>{d.legalEntity.name}</td>
                <td style={cellStyle}>{Number(d.totalDebt).toLocaleString("ru-RU")}</td>
                <td style={cellStyle}>
                  {Number(d.overdueDebt) > 0 ? (
                    <span style={{ color: "var(--danger)" }}>{Number(d.overdueDebt).toLocaleString("ru-RU")}</span>
                  ) : (
                    "—"
                  )}
                </td>
                <td style={cellStyle}>{d.daysOverdue > 0 ? d.daysOverdue : "—"}</td>
              </tr>
            ))}
          {debts.filter((d) => Number(d.totalDebt) !== 0).length === 0 && (
            <tr>
              <td style={cellStyle} colSpan={5}>
                Задолженности нет
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}
