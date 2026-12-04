"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Gift } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type BonusBalanceEntry } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { BonusDialog } from "@/components/client-actions";
import { BONUS_TYPE_LABELS, formatBonus, isMoneyBonus } from "@/lib/bonus-labels";
import { formatDateTime, formatMoney } from "@/lib/format";


/** Clients' bonuses: what each has now, the last operation, and a quick "Бонус" per row. */
export default function BonusesPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const canAccrue = can("bonuses.accrue");

  const [balances, setBalances] = useState<BonusBalanceEntry[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ client: { id: string; name: string } | null } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listBonusBalances(accessToken)
      .then(setBalances)
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  useEffect(load, [load]);

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const rows = balances ?? [];
  const moneyTotal = rows.filter((b) => isMoneyBonus(b.unit)).reduce((sum, b) => sum + Number(b.balance), 0);
  const oldUnits = rows.filter((b) => !isMoneyBonus(b.unit) && Number(b.balance) !== 0).length;

  return (
    <main>
      <AppHeader
        title="Бонусы"
        subtitle={
          balances
            ? `В сумах: ${formatMoney(moneyTotal)} сум${oldUnits ? ` · старых остатков в тоннах: ${oldUnits}` : ""}`
            : undefined
        }
        hint="Бонусы считаются в деньгах (сум). Старые остатки в тоннах — спишите их и начислите сумму в сумах. Кнопка «Бонус» в строке — начислить или списать; имя клиента — его история."
        actions={
          canAccrue ? (
            <button onClick={() => setDialog({ client: null })} className="btn dark">
              <Gift size={16} aria-hidden /> Бонус
            </button>
          ) : undefined
        }
      />

      {note && <p className="small" style={{ color: "var(--success)", marginBottom: 12 }}>{note}</p>}
      {listError && <p className="neg">{listError}</p>}

      <table className="tight">
        <thead>
          <tr>
            <th>Клиент</th>
            <th className="num">Остаток бонуса</th>
            <th>Последняя операция</th>
            {canAccrue && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={`${b.clientId}|${b.unit}`}>
              <td>
                <Link href={`/bonuses/${b.clientId}`}>{b.clientName}</Link>
              </td>
              <td className="num">
                <strong>{formatBonus(b.balance, b.unit)}</strong>
                {!isMoneyBonus(b.unit) && <div className="small">старый, в тоннах</div>}
              </td>
              <td className="small">
                {b.lastOperation
                  ? `${BONUS_TYPE_LABELS[b.lastOperation.type]} ${formatBonus(b.lastOperation.quantity, b.unit, true)} · ${formatDateTime(b.lastOperation.createdAt)}`
                  : "—"}
              </td>
              {canAccrue && (
                <td className="num">
                  <button type="button" className="btn sm" onClick={() => setDialog({ client: { id: b.clientId, name: b.clientName } })}>
                    Бонус
                  </button>
                </td>
              )}
            </tr>
          ))}
          {balances && rows.length === 0 && (
            <tr>
              <td colSpan={canAccrue ? 4 : 3} className="small">
                Бонусов пока нет — нажмите «Бонус», чтобы начислить первый.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {dialog && (
        <BonusDialog
          client={dialog.client}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            setNote(message);
            load();
          }}
        />
      )}
    </main>
  );
}
