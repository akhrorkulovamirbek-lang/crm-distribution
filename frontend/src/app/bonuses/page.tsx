"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type BonusBalanceEntry, type ClientRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { BONUS_TYPE_LABELS, formatBonusQuantity, formatSignedBonusQuantity } from "@/lib/bonus-labels";
import { cellStyle, formRowStyle, inputStyle, labelStyle, primaryButtonStyle } from "@/lib/ui-styles";

export default function BonusesPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();

  const [balances, setBalances] = useState<BonusBalanceEntry[]>([]);
  const [listError, setListError] = useState<string | null>(null);

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [showClientPicker, setShowClientPicker] = useState(false);
  const [pickedClientId, setPickedClientId] = useState("");

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken) return;
    api
      .listBonusBalances(accessToken)
      .then(setBalances)
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) return;
    api.listClients(accessToken).then(setClients).catch(() => undefined);
  }, [accessToken]);

  function openPickedClient(e: FormEvent) {
    e.preventDefault();
    if (pickedClientId) router.push(`/bonuses/${pickedClientId}`);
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
        title="Бонусы"
        hint="Бонусы клиентов: сколько начислено и списано. Откройте клиента, чтобы увидеть историю, или проведите операцию."
        actions={
          <button onClick={() => setShowClientPicker((v) => !v)} className="btn dark">
            + Бонусная операция
          </button>
        }
      />

      {showClientPicker && (
        <form onSubmit={openPickedClient} style={formRowStyle}>
          <label style={{ ...labelStyle, flex: 1 }}>
            Клиент
            <select value={pickedClientId} onChange={(e) => setPickedClientId(e.target.value)} required style={inputStyle}>
              <option value="" disabled>
                Выберите клиента
              </option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" style={primaryButtonStyle}>
            Открыть бонусы клиента
          </button>
        </form>
      )}

      {listError && <p style={{ color: "var(--danger)" }}>{listError}</p>}

      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
            <th style={cellStyle}>Клиент</th>
            <th style={cellStyle}>Баланс</th>
            <th style={cellStyle}>Единица измерения</th>
            <th style={cellStyle}>Последняя операция</th>
          </tr>
        </thead>
        <tbody>
          {balances.map((b) => (
            <tr key={`${b.clientId}|${b.unit}`} style={{ borderBottom: "1px solid var(--border)" }}>
              <td style={cellStyle}>
                <Link href={`/bonuses/${b.clientId}`} style={{ textDecoration: "underline" }}>
                  {b.clientName}
                </Link>
              </td>
              <td style={cellStyle}>{formatBonusQuantity(b.balance)}</td>
              <td style={cellStyle}>{b.unit}</td>
              <td style={cellStyle}>
                {b.lastOperation
                  ? `${BONUS_TYPE_LABELS[b.lastOperation.type]} ${formatSignedBonusQuantity(b.lastOperation.quantity)} · ${new Date(b.lastOperation.createdAt).toLocaleString("ru-RU")}`
                  : "—"}
              </td>
            </tr>
          ))}
          {balances.length === 0 && !listError && (
            <tr>
              <td style={cellStyle} colSpan={4}>
                Бонусов пока нет
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}
