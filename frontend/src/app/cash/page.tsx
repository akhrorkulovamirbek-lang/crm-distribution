"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Banknote, Landmark, Minus, Plus } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type CashAccountKind, type CashBook, type CashLine } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { ExpenseDialog, PaymentDialog } from "@/components/client-actions";
import { ColumnFilterHeader, isFilterActive, type ColumnFilterSpec, type ColumnFilterValue } from "@/components/column-filter";
import { formatDateTime, formatMoney } from "@/lib/format";

const ACCOUNT: Record<CashAccountKind, string> = { CASH: "Наличная касса", BANK: "Расчётный счёт" };
const ACCOUNT_SHORT: Record<CashAccountKind, string> = { CASH: "Касса", BANK: "Счёт" };

type PresetKey = "today" | "week" | "month" | "quarter" | "year";
// the same switch as on «Обзор»
const PRESETS: { key: PresetKey; label: string }[] = [
  { key: "today", label: "Сегодня" },
  { key: "week", label: "7 дней" },
  { key: "month", label: "Месяц" },
  { key: "quarter", label: "Квартал" },
  { key: "year", label: "Год" },
];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Dates of a preset from the viewer's today — only called from a click. */
function presetRange(key: PresetKey) {
  const now = new Date();
  const start = new Date(now);
  if (key === "week") start.setDate(now.getDate() - 6);
  if (key === "month") start.setDate(1);
  if (key === "quarter") start.setMonth(Math.floor(now.getMonth() / 3) * 3, 1);
  if (key === "year") start.setMonth(0, 1);
  return { from: key === "today" ? iso(now) : iso(start), to: iso(now) };
}

type Dialog = { type: "INCOME" | "OPENING" | "TRANSFER" | "EXPENSE" | "PAYMENT" } | null;
type ColKey = "account" | "title" | "counterparty";
type Filters = Partial<Record<ColKey, ColumnFilterValue>>;

const textOf = (r: CashLine, key: ColKey) => (key === "account" ? ACCOUNT_SHORT[r.account] : key === "title" ? r.title : r.counterparty || "—");

/** Касса: what is in the cash box and on the bank account, and every movement of money. */
export default function CashPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const canEdit = can("cash.edit");
  const [preset, setPreset] = useState<PresetKey>("month");
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [book, setBook] = useState<CashBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [note, setNote] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({});

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .getCashBook(accessToken, range?.from, range?.to)
      .then((b) => {
        setBook(b);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, range]);

  useEffect(load, [load]);

  async function remove(id: string) {
    if (!accessToken) return;
    try {
      await api.deleteCashOperation(accessToken, id);
      setNote("Операция удалена.");
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось удалить");
    }
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const rows = (book?.rows ?? []).filter((r) => (Object.entries(filters) as [ColKey, ColumnFilterValue][]).every(([k, f]) => !f.values?.length || f.values.includes(textOf(r, k))));
  const specFor = (key: ColKey): ColumnFilterSpec => {
    const counts = new Map<string, number>();
    for (const r of book?.rows ?? []) counts.set(textOf(r, key), (counts.get(textOf(r, key)) ?? 0) + 1);
    return { kind: "values", options: [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], "ru")).map(([value, count]) => ({ value, label: value, count })) };
  };
  const setFilter = (key: ColKey, v: ColumnFilterValue | undefined) =>
    setFilters((cur) => {
      const next = { ...cur };
      if (v && isFilterActive(v)) next[key] = v;
      else delete next[key];
      return next;
    });
  const totalIn = rows.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0);
  const totalOut = -rows.filter((r) => r.amount < 0).reduce((s, r) => s + r.amount, 0);
  const periodText = book ? (book.period.from === book.period.to ? book.period.from.split("-").reverse().join(".") : `${book.period.from.split("-").reverse().join(".")} — ${book.period.to.split("-").reverse().join(".")}`) : "";

  return (
    <main>
      <AppHeader
        title="Касса"
        subtitle={book ? `Всего денег: ${formatMoney(book.balances.CASH + book.balances.BANK)}` : undefined}
        hint="Все деньги завода: наличные в кассе и на расчётном счёте. Оплаты клиентов, оплаты поставщикам и расходы попадают сюда сами — по способу оплаты. Всё можно внести прямо отсюда."
        actions={
          canEdit ? (
            <>
              <button type="button" className="btn" onClick={() => setDialog({ type: "PAYMENT" })}>
                <Plus size={16} aria-hidden /> Оплата клиента
              </button>
              <button type="button" className="btn" onClick={() => setDialog({ type: "EXPENSE" })}>
                <Minus size={16} aria-hidden /> Расход
              </button>
              <button type="button" className="btn" onClick={() => setDialog({ type: "INCOME" })}>
                <Plus size={16} aria-hidden /> Прочий приход
              </button>
              <button type="button" className="btn" onClick={() => setDialog({ type: "TRANSFER" })}>
                <ArrowLeftRight size={16} aria-hidden /> Перевод
              </button>
              <button type="button" className="btn ghost" onClick={() => setDialog({ type: "OPENING" })}>
                Начальный остаток
              </button>
            </>
          ) : undefined
        }
      />

      {error && <p className="neg">{error}</p>}
      {note && <p className="small" style={{ color: "var(--success)", marginBottom: 12 }}>{note}</p>}

      {book && (
        <>
          <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
            {(["CASH", "BANK"] as CashAccountKind[]).map((a) => {
              const t = book.periodTotals[a];
              const Icon = a === "CASH" ? Banknote : Landmark;
              return (
                <div key={a} className="card">
                  <div className="small" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <Icon size={16} aria-hidden /> {ACCOUNT[a]} — сейчас
                  </div>
                  <div className="kpi-value" style={book.balances[a] < 0 ? { color: "var(--danger)" } : undefined}>
                    {formatMoney(book.balances[a])}
                  </div>
                  <div className="small" style={{ marginTop: 6 }}>
                    За период: на начало {formatMoney(t.opening)} · <span style={{ color: "var(--success)" }}>+{formatMoney(t.in)}</span> ·{" "}
                    <span className="neg">−{formatMoney(t.out)}</span> · на конец {formatMoney(t.closing)}
                  </div>
                  {book.balances[a] < 0 && (
                    <div className="small neg" style={{ marginTop: 6 }}>
                      Остаток ниже нуля — скорее всего, не внесён начальный остаток.
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="toolbar" style={{ justifyContent: "space-between" }}>
            <div className="segmented" role="group" aria-label="Период">
              {PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  aria-pressed={preset === p.key}
                  onClick={() => {
                    setPreset(p.key);
                    setRange(p.key === "month" ? null : presetRange(p.key));
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <span className="small">{periodText}</span>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table className="tight">
              <thead>
                <tr>
                  <th>Дата</th>
                  {(["account", "title", "counterparty"] as ColKey[]).map((k) => (
                    <ColumnFilterHeader
                      key={k}
                      label={k === "account" ? "Где" : k === "title" ? "Операция" : "Клиент / поставщик / статья"}
                      spec={specFor(k)}
                      value={filters[k]}
                      onChange={(v) => setFilter(k, v)}
                      sortDir={null}
                      onSort={() => undefined}
                    />
                  ))}
                  <th className="num">Приход</th>
                  <th className="num">Расход</th>
                  <th className="num">Остаток</th>
                  <th>Комментарий</th>
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td className="small">{formatDateTime(r.date)}</td>
                    <td>{ACCOUNT_SHORT[r.account]}</td>
                    <td>{r.title}</td>
                    <td style={{ whiteSpace: "normal" }}>{r.href && r.counterparty ? <Link href={r.href}>{r.counterparty}</Link> : r.counterparty || "—"}</td>
                    <td className="num" style={{ color: "var(--success)" }}>{r.amount > 0 ? formatMoney(r.amount) : ""}</td>
                    <td className="num neg">{r.amount < 0 ? formatMoney(-r.amount) : ""}</td>
                    <td className="num small">{formatMoney(r.balanceAfter)}</td>
                    <td style={{ whiteSpace: "normal" }} className="small">
                      {r.comment ?? ""}
                    </td>
                    {canEdit && (
                      <td className="num">
                        {r.operationId && r.kind !== "transfer_in" && (
                          <button type="button" className="btn sm ghost" onClick={() => remove(r.operationId!)} title="Удалить ошибочную операцию">
                            Удалить
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={canEdit ? 9 : 8} className="small">
                      За этот период движений нет
                    </td>
                  </tr>
                )}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={4}>
                      <strong>Итого за период</strong>
                    </td>
                    <td className="num" style={{ color: "var(--success)" }}>
                      <strong>{formatMoney(totalIn)}</strong>
                    </td>
                    <td className="num neg">
                      <strong>{formatMoney(totalOut)}</strong>
                    </td>
                    <td colSpan={canEdit ? 3 : 2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}

      {dialog?.type === "PAYMENT" && (
        <PaymentDialog
          client={null}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            setNote(message);
            load();
          }}
        />
      )}
      {dialog?.type === "EXPENSE" && (
        <ExpenseDialog
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            setNote(message);
            load();
          }}
        />
      )}
      {dialog && dialog.type !== "PAYMENT" && dialog.type !== "EXPENSE" && (
        <CashDialog
          type={dialog.type}
          balances={book?.balances ?? { CASH: 0, BANK: 0 }}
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

function CashDialog({
  type,
  balances,
  onClose,
  onDone,
}: {
  type: "INCOME" | "OPENING" | "TRANSFER";
  balances: Record<CashAccountKind, number>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { accessToken } = useAuth();
  const [account, setAccount] = useState<CashAccountKind>("CASH");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const title = type === "INCOME" ? "Прочий приход" : type === "OPENING" ? "Начальный остаток" : "Перевод между кассой и счётом";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setSaving(true);
    setError(null);
    try {
      await api.createCashOperation(accessToken, { type, account, amount: Number(amount), date: date || undefined, comment: comment || undefined });
      onDone(
        type === "TRANSFER"
          ? `Переведено ${formatMoney(Number(amount))}: ${account === "CASH" ? "из кассы на счёт" : "со счёта в кассу"}.`
          : `${title}: ${formatMoney(Number(amount))} — ${ACCOUNT[account].toLowerCase()}.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <form className="modal card" onSubmit={submit} role="dialog" aria-label={title}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <h2>{title}</h2>
          <button type="button" className="btn sm ghost" onClick={onClose} aria-label="Закрыть">
            ✕
          </button>
        </div>
        <p className="small" style={{ margin: "4px 0 14px" }}>
          {type === "INCOME"
            ? "Деньги не от клиента: заём, возврат, прочее. Оплаты клиентов вносятся в «Оплаты» или из карточки клиента."
            : type === "OPENING"
              ? "Сколько денег было в кассе или на счёте, когда начали вести учёт в системе. Укажите дату — с неё пойдёт остаток."
              : "Сдали наличные в банк или сняли со счёта. Общая сумма денег не меняется."}
        </p>
        <div style={{ display: "grid", gap: 14 }}>
          <div className="field">
            <span className="lbl">{type === "TRANSFER" ? "Откуда" : "Куда"}</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {(["CASH", "BANK"] as CashAccountKind[]).map((a) => (
                <button key={a} type="button" className="chip" aria-pressed={account === a} onClick={() => setAccount(a)}>
                  {type === "TRANSFER" ? (a === "CASH" ? "Из кассы на счёт" : "Со счёта в кассу") : ACCOUNT[a]}
                </button>
              ))}
            </div>
            {type === "TRANSFER" && <span className="small">Сейчас: {formatMoney(balances[account])}</span>}
          </div>
          <div className="grid2" style={{ gap: 12 }}>
            <label className="field">
              <span className="lbl">Сумма</span>
              <input className="input" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus />
            </label>
            <label className="field">
              <span className="lbl">Дата (если не сегодня)</span>
              <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span className="lbl">Комментарий</span>
            <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} />
          </label>
        </div>
        {error && <p className="neg" style={{ marginTop: 10 }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn pri" disabled={saving}>
            {saving ? "Сохранение..." : "Сохранить"}
          </button>
        </div>
      </form>
    </div>
  );
}
