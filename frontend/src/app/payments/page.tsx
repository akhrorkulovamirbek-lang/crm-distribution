"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ClientRecord, type DebtListEntry, type PaymentRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { formatDateTime, formatMoney } from "@/lib/format";

/** The two ways money reaches the plant. Stored as the text itself, as payments always were. */
const PAYMENT_METHODS = ["Наличные", "Перечисление"] as const;

/** A legal entity's balance in words: positive = owes the plant, negative = paid in advance. */
function Balance({ amount, size = 22 }: { amount: number; size?: number }) {
  if (amount > 0) return <strong className="neg" style={{ fontSize: size }}>Долг {formatMoney(amount)}</strong>;
  if (amount < 0) return <strong style={{ fontSize: size, color: "var(--success)" }}>Предоплата {formatMoney(-amount)}</strong>;
  return <strong style={{ fontSize: size }}>Расчёты закрыты</strong>;
}

export default function PaymentsPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const canCreate = can("finance.payment.create");

  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientRecord[]>([]);

  // «Внести оплату» from Долги or a client card lands here with #new: the form starts open
  const [showForm, setShowForm] = useState(() => typeof window !== "undefined" && window.location.hash === "#new");
  const [clientId, setClientId] = useState("");
  // the selected client's legal entities with their balances, tagged with the client they belong to
  const [balances, setBalances] = useState<{ clientId: string; rows: DebtListEntry[] } | null>(null);
  const [legalEntityId, setLegalEntityId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [comment, setComment] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  function reload() {
    if (!accessToken) return;
    api
      .listPayments(accessToken)
      .then(setPayments)
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }

  useEffect(reload, [accessToken]);

  useEffect(() => {
    if (!accessToken) return;
    api.listClients(accessToken).then(setClients).catch(() => undefined);
  }, [accessToken]);

  function loadBalances(forClientId: string) {
    if (!accessToken || !forClientId) return;
    api
      .listDebts(accessToken, { clientId: forClientId })
      .then((rows) => {
        setBalances({ clientId: forClientId, rows });
        // one legal entity — nothing to choose
        if (rows.length === 1) setLegalEntityId(rows[0].legalEntity.id);
      })
      .catch(() => setBalances({ clientId: forClientId, rows: [] }));
  }

  function chooseClient(id: string) {
    setClientId(id);
    setLegalEntityId("");
    setBalances(null);
    loadBalances(id);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || !legalEntityId) return;
    setFormError(null);
    setIsSubmitting(true);
    try {
      await api.createPayment(accessToken, {
        legalEntityId,
        amount: Number(amount),
        method,
        comment: comment.trim() || undefined,
      });
      const entity = rows.find((r) => r.legalEntity.id === legalEntityId);
      setSavedNote(`Оплата ${formatMoney(Number(amount))} от «${entity?.legalEntity.name ?? "клиента"}» внесена.`);
      setAmount("");
      setComment("");
      loadBalances(clientId);
      reload();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Не удалось добавить оплату");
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

  const rows = balances?.clientId === clientId ? balances.rows : [];
  const selected = rows.find((r) => r.legalEntity.id === legalEntityId);
  const current = selected ? Number(selected.totalDebt) : null;
  const after = current !== null && Number(amount) > 0 ? current - Number(amount) : null;

  return (
    <main>
      <AppHeader
        title="Долги и оплаты"
        subtitle={`Всего оплат: ${payments.length}`}
        hint="Все оплаты клиентов. Внесённая оплата сразу уменьшает долг юрлица."
        actions={
          canCreate && (
            <button onClick={() => setShowForm((v) => !v)} className="btn dark">
              Внести оплату
            </button>
          )
        }
      />

      {savedNote && <p className="small" style={{ marginBottom: 12 }}>{savedNote}</p>}

      {showForm && (
        <form onSubmit={submit} className="card" style={{ marginBottom: 24 }}>
          <div className="grid2">
            <div>
              <label className="field" style={{ marginBottom: 14 }}>
                <span className="lbl">Клиент</span>
                <select className="select" value={clientId} onChange={(e) => chooseClient(e.target.value)} required style={{ width: "100%" }}>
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

              {clientId && (
                <label className="field" style={{ marginBottom: 14 }}>
                  <span className="lbl">Юрлицо</span>
                  <select className="select" value={legalEntityId} onChange={(e) => setLegalEntityId(e.target.value)} required style={{ width: "100%" }}>
                    <option value="" disabled>
                      {balances ? (rows.length ? "Выберите юрлицо" : "У клиента нет юрлиц") : "Загрузка..."}
                    </option>
                    {rows.map((r) => {
                      const debt = Number(r.totalDebt);
                      const note = debt > 0 ? `долг ${formatMoney(debt)}` : debt < 0 ? `предоплата ${formatMoney(-debt)}` : "расчёты закрыты";
                      return (
                        <option key={r.legalEntity.id} value={r.legalEntity.id}>
                          {r.legalEntity.name} — {note}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}

              <div className="grid2">
                <label className="field">
                  <span className="lbl">Сумма</span>
                  <input className="input" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                </label>
                <label className="field">
                  <span className="lbl">Способ оплаты</span>
                  <select className="select" value={method} onChange={(e) => setMethod(e.target.value)} required style={{ width: "100%" }}>
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="field" style={{ marginTop: 14 }}>
                <span className="lbl">Комментарий (необязательно)</span>
                <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Номер платёжки, кто принёс" />
              </label>

              <button type="submit" disabled={isSubmitting || !legalEntityId} className="btn pri" style={{ marginTop: 16 }}>
                {isSubmitting ? "Сохранение..." : "Внести оплату"}
              </button>
              {formError && <p className="neg" style={{ marginTop: 10 }}>{formError}</p>}
            </div>

            <aside className="calc">
              {current === null ? (
                <p className="small">Выберите клиента и юрлицо — здесь появится его долг или предоплата.</p>
              ) : (
                <>
                  <div className="small">Сейчас</div>
                  <Balance amount={current} />
                  {selected && Number(selected.overdueDebt) > 0 && (
                    <div className="small neg" style={{ marginTop: 4 }}>
                      из них просрочено {formatMoney(Number(selected.overdueDebt))}
                    </div>
                  )}
                  {after !== null && (
                    <div style={{ marginTop: 18 }}>
                      <div className="small">После этой оплаты</div>
                      <Balance amount={after} size={18} />
                    </div>
                  )}
                </>
              )}
            </aside>
          </div>
        </form>
      )}

      {listError && <p className="neg">{listError}</p>}

      <table className="tight">
        <thead>
          <tr>
            <th>Дата</th>
            <th>Клиент</th>
            <th>Юрлицо</th>
            <th className="num">Сумма</th>
            <th>Способ</th>
            <th>Комментарий</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <td>{formatDateTime(p.paymentDate)}</td>
              <td>{p.legalEntity.client.name}</td>
              <td>{p.legalEntity.name}</td>
              <td className="num">
                <strong>{formatMoney(Number(p.amount))}</strong>
              </td>
              <td>{p.method}</td>
              <td style={{ whiteSpace: "normal" }}>{p.comment ?? ""}</td>
            </tr>
          ))}
          {payments.length === 0 && !listError && (
            <tr>
              <td colSpan={6}>Оплат пока нет</td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}
