"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, MONEY_METHOD_LABELS, type ExpenseRecord, type MoneyMethod } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { formatMoney } from "@/lib/format";

const COMMON_CATEGORIES = ["Зарплата", "Топливо", "Электроэнергия", "Ремонт", "Транспорт", "Налоги", "Аренда", "Прочее"];

/** Money the plant spends on anything but a supplier's material. Supplier payments live on
 * Поставщики; both count as Расход on Обзор. */
export default function ExpensesPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const canEdit = can("suppliers.edit");

  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [period, setPeriod] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<MoneyMethod>("CASH");
  const [date, setDate] = useState("");
  const [comment, setComment] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listExpenses(accessToken, period.from || undefined, period.to || undefined)
      .then(setExpenses)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, period]);

  useEffect(load, [load]);

  useEffect(() => {
    if (!accessToken || !canEdit) return;
    api.listExpenseCategories(accessToken).then(setCategories).catch(() => undefined);
  }, [accessToken, canEdit]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setFormError(null);
    setIsSaving(true);
    try {
      await api.createExpense(accessToken, { category, amount: Number(amount), method, date: date || undefined, comment: comment || undefined });
      setAmount("");
      setComment("");
      load();
      api.listExpenseCategories(accessToken).then(setCategories).catch(() => undefined);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Не удалось сохранить расход");
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const cash = expenses.filter((e) => e.method === "CASH").reduce((sum, e) => sum + Number(e.amount), 0);
  const transfer = expenses.filter((e) => e.method === "TRANSFER").reduce((sum, e) => sum + Number(e.amount), 0);
  const suggestions = [...new Set([...categories, ...COMMON_CATEGORIES])];

  return (
    <main>
      <AppHeader
        title="Расходы"
        subtitle={`Наличными ${formatMoney(cash)} · перечислением ${formatMoney(transfer)} · всего ${formatMoney(cash + transfer)}`}
        hint="Всё, кроме оплаты сырья: зарплата, топливо, ремонт, налоги. Оплаты поставщикам вносятся в «Поставщиках». На «Обзоре» всё складывается в общий расход."
        actions={
          canEdit && (
            <button className="btn dark" onClick={() => setShowForm((v) => !v)}>
              Добавить расход
            </button>
          )
        }
      />

      <div className="toolbar" style={{ alignItems: "flex-end" }}>
        <label className="field" style={{ flex: "0 1 170px" }}>
          <span className="lbl">С</span>
          <input className="input" type="date" value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} />
        </label>
        <label className="field" style={{ flex: "0 1 170px" }}>
          <span className="lbl">По</span>
          <input className="input" type="date" value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} />
        </label>
        {!period.from && !period.to && <span className="small" style={{ paddingBottom: 11 }}>показан текущий месяц</span>}
      </div>

      {showForm && (
        <form onSubmit={submit} className="card" style={{ display: "flex", gap: 14, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 20 }}>
          <label className="field" style={{ flex: "1 1 200px" }}>
            <span className="lbl">На что</span>
            <input className="input" list="expense-categories" value={category} onChange={(e) => setCategory(e.target.value)} required maxLength={80} placeholder="Зарплата" />
            <datalist id="expense-categories">
              {suggestions.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <label className="field" style={{ flex: "0 1 160px" }}>
            <span className="lbl">Сумма</span>
            <input className="input" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </label>
          <label className="field" style={{ flex: "0 1 170px" }}>
            <span className="lbl">Способ</span>
            <select className="select" value={method} onChange={(e) => setMethod(e.target.value as MoneyMethod)}>
              {(Object.keys(MONEY_METHOD_LABELS) as MoneyMethod[]).map((m) => (
                <option key={m} value={m}>
                  {MONEY_METHOD_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ flex: "0 1 170px" }}>
            <span className="lbl">Дата (если не сегодня)</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field" style={{ flex: "1 1 200px" }}>
            <span className="lbl">Комментарий</span>
            <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} />
          </label>
          <button type="submit" disabled={isSaving} className="btn pri">
            {isSaving ? "Сохранение..." : "Записать расход"}
          </button>
          {formError && <p className="neg" style={{ width: "100%" }}>{formError}</p>}
        </form>
      )}

      {error && <p className="neg">{error}</p>}

      <table className="tight">
        <thead>
          <tr>
            <th>Дата</th>
            <th>На что</th>
            <th>Способ</th>
            <th className="num">Сумма</th>
            <th>Комментарий</th>
          </tr>
        </thead>
        <tbody>
          {expenses.map((e) => (
            <tr key={e.id}>
              <td>{new Date(e.date).toLocaleDateString("ru-RU")}</td>
              <td>{e.category}</td>
              <td>{MONEY_METHOD_LABELS[e.method]}</td>
              <td className="num">
                <strong>{formatMoney(Number(e.amount))}</strong>
              </td>
              <td style={{ whiteSpace: "normal" }}>{e.comment ?? ""}</td>
            </tr>
          ))}
          {expenses.length === 0 && !error && (
            <tr>
              <td colSpan={5} className="small">
                Расходов за этот период нет
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}
