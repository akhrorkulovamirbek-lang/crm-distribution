"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  api,
  ApiError,
  type BonusOperationType,
  type BonusTransactionRecord,
  type ClientBonusBalance,
  type ClientRecord,
  type OrderRecord,
} from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { BONUS_TYPE_LABELS, formatBonus } from "@/lib/bonus-labels";
import { cellStyle, formRowStyle, infoLineStyle, inputStyle, labelStyle, primaryButtonStyle } from "@/lib/ui-styles";

const OPERATION_TYPES = Object.keys(BONUS_TYPE_LABELS) as BonusOperationType[];
// бонусы считаются в деньгах; другие единицы — для старых записей и особых случаев

export default function ClientBonusesPage() {
  return (
    <Suspense
      fallback={
        <main style={{ padding: 32 }}>
          <p>Загрузка...</p>
        </main>
      }
    >
      <ClientBonusesContent />
    </Suspense>
  );
}

function ClientBonusesContent() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();
  const params = useParams<{ clientId: string }>();
  const clientId = params.clientId;

  const [client, setClient] = useState<ClientRecord | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [balances, setBalances] = useState<ClientBonusBalance[]>([]);
  const [transactions, setTransactions] = useState<BonusTransactionRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [type, setType] = useState<BonusOperationType>("ACCRUAL");
  const [unit, setUnit] = useState("сум");
  const [quantity, setQuantity] = useState("");
  const [legalEntityId, setLegalEntityId] = useState("");
  const [relatedOrderId, setRelatedOrderId] = useState("");
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const loadBonuses = useCallback(() => {
    if (!accessToken) return;
    Promise.all([api.getClientBonuses(accessToken, clientId), api.listClientBonusTransactions(accessToken, clientId)])
      .then(([nextBalances, nextTransactions]) => {
        setBalances(nextBalances);
        setTransactions(nextTransactions);
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, clientId]);

  useEffect(loadBonuses, [loadBonuses]);

  // Client name / legal entities / orders only feed the header and the form's optional selects —
  // a user who may see bonuses but not, say, orders still gets a working page.
  useEffect(() => {
    if (!accessToken) return;
    api.getClient(accessToken, clientId).then(setClient).catch(() => undefined);
    api.listOrders(accessToken, { clientId }).then(setOrders).catch(() => undefined);
  }, [accessToken, clientId]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setFormError(null);
    setIsSubmitting(true);
    try {
      await api.createBonusOperation(accessToken, {
        clientId,
        type,
        unit,
        quantity: Number(quantity),
        legalEntityId: legalEntityId || undefined,
        relatedOrderId: relatedOrderId || undefined,
        reason,
        comment: comment || undefined,
      });
      setQuantity("");
      setRelatedOrderId("");
      setReason("");
      setComment("");
      setShowForm(false);
      loadBonuses();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Не удалось провести операцию");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const isAdjustment = type === "ADJUSTMENT";

  return (
    <main style={{ padding: 32, maxWidth: 960, margin: "0 auto" }}>
      <AppHeader title="Бонусы клиента" />

      <p style={{ marginBottom: 16, fontSize: 14 }}>
        <Link href="/bonuses" style={{ textDecoration: "underline" }}>
          ← Все бонусы
        </Link>
      </p>

      {loadError && <p style={{ color: "var(--danger)" }}>{loadError}</p>}

      <section style={{ marginBottom: 24, padding: 16, border: "1px solid var(--border-strong)", borderRadius: 8 }}>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>{client?.name ?? "Клиент"}</h2>
        {balances.length === 0 && <p style={infoLineStyle}>Бонусов пока нет</p>}
        {balances.map((b) => (
          <p key={b.unit} style={infoLineStyle}>
            Баланс: <strong>{formatBonus(b.balance, b.unit)}</strong>
          </p>
        ))}
      </section>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h3 style={{ fontSize: 16 }}>История движений</h3>
        <button onClick={() => setShowForm((v) => !v)} style={primaryButtonStyle}>
          + Бонусная операция
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} style={formRowStyle}>
          <label style={labelStyle}>
            Тип операции
            <select value={type} onChange={(e) => setType(e.target.value as BonusOperationType)} style={inputStyle}>
              {OPERATION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {BONUS_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            {isAdjustment ? "Количество (может быть со знаком «−»)" : "Количество"}
            <input
              type="number"
              step="0.001"
              min={isAdjustment ? undefined : "0.001"}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              required
              style={inputStyle}
            />
          </label>
          <label style={labelStyle}>
            Единица
            {/* new bonuses are money; an old non-money balance can still be written off in its own unit */}
            <select value={unit} onChange={(e) => setUnit(e.target.value)} required style={inputStyle}>
              {["сум", ...balances.map((b) => b.unit).filter((u) => u !== "сум")].map((u) => (
                <option key={u} value={u}>
                  {u === "сум" ? "сум" : `${u} (старый остаток)`}
                </option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            Юрлицо (необязательно)
            <select value={legalEntityId} onChange={(e) => setLegalEntityId(e.target.value)} style={inputStyle}>
              <option value="">—</option>
              {(client?.legalEntities ?? []).map((le) => (
                <option key={le.id} value={le.id}>
                  {le.name}
                </option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            Заказ (необязательно)
            <select value={relatedOrderId} onChange={(e) => setRelatedOrderId(e.target.value)} style={inputStyle}>
              <option value="">—</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orderNumber}
                </option>
              ))}
            </select>
          </label>
          <label style={{ ...labelStyle, flex: 1, minWidth: 200 }}>
            Причина
            <input value={reason} onChange={(e) => setReason(e.target.value)} required style={inputStyle} />
          </label>
          <label style={{ ...labelStyle, flex: 1, minWidth: 200 }}>
            Комментарий
            <input value={comment} onChange={(e) => setComment(e.target.value)} style={inputStyle} />
          </label>
          <button type="submit" disabled={isSubmitting} style={primaryButtonStyle}>
            {isSubmitting ? "Сохранение..." : "Провести"}
          </button>
          {formError && <p style={{ color: "var(--danger)", width: "100%" }}>{formError}</p>}
        </form>
      )}

      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
            <th style={cellStyle}>Дата</th>
            <th style={cellStyle}>Операция</th>
            <th style={cellStyle}>Количество</th>
            <th style={cellStyle}>Юрлицо</th>
            <th style={cellStyle}>Заказ</th>
            <th style={cellStyle}>Причина</th>
            <th style={cellStyle}>Пользователь</th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((t) => (
            <tr key={t.id} style={{ borderBottom: "1px solid var(--border)" }}>
              <td style={cellStyle}>{new Date(t.createdAt).toLocaleString("ru-RU")}</td>
              <td style={cellStyle}>{BONUS_TYPE_LABELS[t.type]}</td>
              <td style={{ ...cellStyle, whiteSpace: "nowrap" }}>
                {formatBonus(t.quantity, t.unit, true)}
              </td>
              <td style={cellStyle}>{t.legalEntity?.name ?? "—"}</td>
              <td style={cellStyle}>
                {t.relatedOrder ? (
                  <Link href={`/orders/${t.relatedOrder.id}`} style={{ textDecoration: "underline" }}>
                    {t.relatedOrder.orderNumber}
                  </Link>
                ) : (
                  "—"
                )}
              </td>
              <td style={cellStyle}>
                {t.reason}
                {t.comment ? <span style={{ opacity: 0.7 }}> — {t.comment}</span> : null}
              </td>
              <td style={cellStyle}>{t.createdByName ?? "—"}</td>
            </tr>
          ))}
          {transactions.length === 0 && (
            <tr>
              <td style={cellStyle} colSpan={7}>
                Операций пока нет
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}
