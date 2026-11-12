"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ApprovalRecord, type ApprovalType } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { cellStyle, primaryButtonStyle, secondaryButtonStyle } from "@/lib/ui-styles";

const TYPE_LABELS: Record<ApprovalType, string> = {
  CREDIT_LIMIT_EXCEEDED: "Превышение кредитного лимита",
  ORDER_EDIT: "Изменение подтверждённого заказа",
  ORDER_CANCEL: "Отмена подтверждённого заказа",
  BONUS_ADJUSTMENT: "Изменение бонуса",
  DEBT_ADJUSTMENT: "Корректировка задолженности",
  OTHER: "Другое",
};

type Tab = "to-approve" | "requested";

export default function ApprovalsPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();

  const [tab, setTab] = useState<Tab>("to-approve");
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  function reload() {
    if (!accessToken) return;
    api
      .listApprovals(accessToken, { filter: tab })
      .then(setApprovals)
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }

  useEffect(reload, [accessToken, tab]);

  async function handleApprove(id: string) {
    if (!accessToken) return;
    setActionError(null);
    setBusyId(id);
    try {
      await api.approveApproval(accessToken, id);
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось одобрить");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(id: string) {
    if (!accessToken) return;
    setActionError(null);
    setBusyId(id);
    try {
      await api.rejectApproval(accessToken, id);
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось отклонить");
    } finally {
      setBusyId(null);
    }
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  return (
    <main>
      <AppHeader
        title="Согласования"
        hint="Заказы сверх лимита, изменения и отмены заказов, корректировки долга и бонусов ждут решения руководителя. Одобрите или отклоните прямо в строке."
      />

      <div className="tabs" role="tablist" aria-label="Какие запросы показать">
        <button type="button" role="tab" className="tab" aria-selected={tab === "to-approve"} onClick={() => setTab("to-approve")}>
          Мне на согласование
        </button>
        <button type="button" role="tab" className="tab" aria-selected={tab === "requested"} onClick={() => setTab("requested")}>
          Мои запросы
        </button>
      </div>

      {listError && <p style={{ color: "var(--danger)" }}>{listError}</p>}
      {actionError && <p style={{ color: "var(--danger)" }}>{actionError}</p>}

      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
            <th style={cellStyle}>Тип</th>
            <th style={cellStyle}>Причина</th>
            <th style={cellStyle}>Кто запросил</th>
            <th style={cellStyle}>Дата</th>
            <th style={cellStyle}>Статус</th>
            {tab === "to-approve" && <th style={cellStyle}>Действия</th>}
          </tr>
        </thead>
        <tbody>
          {approvals.map((a) => (
            <tr key={a.id} style={{ borderBottom: "1px solid var(--border)" }}>
              <td style={cellStyle}>{TYPE_LABELS[a.type]}</td>
              <td style={cellStyle}>{a.reason}</td>
              <td style={cellStyle}>{a.requestedBy.fullName}</td>
              <td style={cellStyle}>{new Date(a.createdAt).toLocaleString("ru-RU")}</td>
              <td style={cellStyle}>
                {a.status === "PENDING" ? "Ожидает" : a.status === "APPROVED" ? "Одобрено" : "Отклонено"}
              </td>
              {tab === "to-approve" && (
                <td style={cellStyle}>
                  {a.status === "PENDING" ? (
                    <div style={{ display: "flex", gap: 6 }}>
                      <button onClick={() => handleApprove(a.id)} disabled={busyId === a.id} style={primaryButtonStyle}>
                        Одобрить
                      </button>
                      <button onClick={() => handleReject(a.id)} disabled={busyId === a.id} style={secondaryButtonStyle}>
                        Отклонить
                      </button>
                    </div>
                  ) : (
                    "—"
                  )}
                </td>
              )}
            </tr>
          ))}
          {approvals.length === 0 && (
            <tr>
              <td style={cellStyle} colSpan={tab === "to-approve" ? 6 : 5}>
                Пусто
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}
