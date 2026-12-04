"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Banknote, CalendarRange, Gift, Plus, Tag } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ClientRecord, type DebtListEntry, type ProductRecord } from "@/lib/api-client";
import { formatMoney, unitShort } from "@/lib/format";

/** Today and the current month in the viewer's calendar. Only called from handlers/effects. */
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** A dialog over the page: title, the form, Cancel/Save. */
function Dialog({ title, subtitle, onClose, onSubmit, saving, submitLabel, error, children }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
  saving: boolean;
  submitLabel: string;
  error: string | null;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal card" onSubmit={onSubmit} role="dialog" aria-label={title}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
          <h2>{title}</h2>
          <button type="button" className="btn sm ghost" onClick={onClose} aria-label="Закрыть">
            ✕
          </button>
        </div>
        {subtitle && <p className="small" style={{ marginBottom: 14 }}>{subtitle}</p>}
        <div style={{ display: "grid", gap: 14, marginTop: subtitle ? 0 : 14 }}>{children}</div>
        {error && <p className="neg" style={{ marginTop: 12 }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn pri" disabled={saving}>
            {saving ? "Сохранение..." : submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Who the operation is for, when the dialog was opened without a client (Долги, Бонусы, Касса). */
function ClientPicker({ value, onChange }: { value: { id: string; name: string } | null; onChange: (c: { id: string; name: string } | null) => void }) {
  const { accessToken } = useAuth();
  const [clients, setClients] = useState<ClientRecord[]>([]);
  useEffect(() => {
    if (!accessToken) return;
    // a dealer's own customers pay and earn bonuses through the dealer
    api.listClients(accessToken, { status: "ACTIVE" }).then((list) => setClients(list.filter((c) => !c.dealerId))).catch(() => undefined);
  }, [accessToken]);
  return (
    <label className="field">
      <span className="lbl">Клиент</span>
      <input
        className="input"
        list="dialog-clients"
        placeholder="Начните печатать название"
        defaultValue={value?.name ?? ""}
        onChange={(e) => {
          const found = clients.find((c) => c.name === e.target.value);
          onChange(found ? { id: found.id, name: found.name } : null);
        }}
        autoFocus
        required
      />
      <datalist id="dialog-clients">
        {clients.map((c) => (
          <option key={c.id} value={c.name} />
        ))}
      </datalist>
    </label>
  );
}

function useSave(onDone: (note: string) => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(action: () => Promise<string>, fallback: string) {
    setSaving(true);
    setError(null);
    try {
      onDone(await action());
    } catch (err) {
      setError(errorText(err, fallback));
    } finally {
      setSaving(false);
    }
  }
  return { saving, error, run };
}

/** Внести оплату: the client's legal entity (picked by itself when there is one), amount, cash/transfer. */
export function PaymentDialog({ client: given, onClose, onDone }: { client: { id: string; name: string } | null; onClose: () => void; onDone: (note: string) => void }) {
  const { accessToken } = useAuth();
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(given);
  const client = picked ?? { id: "", name: "" };
  const [entities, setEntities] = useState<DebtListEntry[] | null>(null);
  const [legalEntityId, setLegalEntityId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("Перечисление");
  const [comment, setComment] = useState("");
  const { saving, error, run } = useSave(onDone);

  useEffect(() => {
    if (!accessToken || !client.id) return;
    api
      .listDebts(accessToken, { clientId: client.id })
      .then((rows) => {
        setEntities(rows);
        if (rows.length === 1) setLegalEntityId(rows[0].legalEntity.id);
      })
      .catch(() => setEntities([]));
  }, [accessToken, client.id]);

  const chosen = entities?.find((e) => e.legalEntity.id === legalEntityId);
  const debt = chosen ? Number(chosen.totalDebt) : null;

  return (
    <Dialog
      title="Внести оплату"
      subtitle={given ? client.name : undefined}
      onClose={onClose}
      saving={saving}
      error={error}
      submitLabel="Внести оплату"
      onSubmit={(e) => {
        e.preventDefault();
        if (!accessToken) return;
        void run(async () => {
          if (!client.id || !legalEntityId) throw new ApiError(400, "Выберите клиента и юрлицо");
          await api.createPayment(accessToken, { legalEntityId, amount: Number(amount), method, comment: comment || undefined });
          return `Оплата ${formatMoney(Number(amount))} от «${client.name}» внесена.`;
        }, "Не удалось внести оплату");
      }}
    >
      {!given && (
        <ClientPicker
          value={picked}
          onChange={(c) => {
            setPicked(c);
            setEntities(null);
            setLegalEntityId("");
          }}
        />
      )}
      {client.id && entities && entities.length !== 1 && (
        <label className="field">
          <span className="lbl">Юрлицо</span>
          <select className="select" value={legalEntityId} onChange={(e) => setLegalEntityId(e.target.value)} required>
            <option value="" disabled>
              {entities.length ? "Выберите юрлицо" : "У клиента нет юрлиц"}
            </option>
            {entities.map((e) => (
              <option key={e.legalEntity.id} value={e.legalEntity.id}>
                {e.legalEntity.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {debt !== null && (
        <div className="small">
          Сейчас:{" "}
          {debt > 0 ? <strong className="neg">долг {formatMoney(debt)}</strong> : debt < 0 ? <strong style={{ color: "var(--success)" }}>предоплата {formatMoney(-debt)}</strong> : "расчёты закрыты"}
          {debt !== null && Number(amount) > 0 && <> · после оплаты: {debt - Number(amount) > 0 ? `долг ${formatMoney(debt - Number(amount))}` : `предоплата ${formatMoney(Number(amount) - debt)}`}</>}
        </div>
      )}
      <div className="grid2" style={{ gap: 12 }}>
        <label className="field">
          <span className="lbl">Сумма</span>
          <input className="input" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus={Boolean(given)} />
        </label>
        <label className="field">
          <span className="lbl">Способ</span>
          <select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option>Перечисление</option>
            <option>Наличные</option>
          </select>
        </label>
      </div>
      <label className="field">
        <span className="lbl">Комментарий</span>
        <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Номер платёжки" />
      </label>
    </Dialog>
  );
}

/** Бонус в деньгах (сум): начислить или списать. */
export function BonusDialog({ client: given, onClose, onDone }: { client: { id: string; name: string } | null; onClose: () => void; onDone: (note: string) => void }) {
  const { accessToken } = useAuth();
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(given);
  const client = picked ?? { id: "", name: "" };
  const [type, setType] = useState<"ACCRUAL" | "WRITE_OFF">("ACCRUAL");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const { saving, error, run } = useSave(onDone);
  return (
    <Dialog
      title="Бонус"
      subtitle={given ? `${client.name} · в сумах` : "В сумах"}
      onClose={onClose}
      saving={saving}
      error={error}
      submitLabel={type === "ACCRUAL" ? "Начислить" : "Списать"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!accessToken) return;
        void run(async () => {
          if (!client.id) throw new ApiError(400, "Выберите клиента");
          await api.createBonusOperation(accessToken, { clientId: client.id, unit: "сум", type, quantity: Number(amount), reason });
          return `${type === "ACCRUAL" ? "Начислено" : "Списано"} ${formatMoney(Number(amount))} сум бонуса — «${client.name}».`;
        }, "Не удалось провести бонус");
      }}
    >
      {!given && <ClientPicker value={picked} onChange={setPicked} />}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="chip" aria-pressed={type === "ACCRUAL"} onClick={() => setType("ACCRUAL")}>
          Начислить
        </button>
        <button type="button" className="chip" aria-pressed={type === "WRITE_OFF"} onClick={() => setType("WRITE_OFF")}>
          Списать
        </button>
      </div>
      <label className="field">
        <span className="lbl">Сумма, сум</span>
        <input className="input" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus={Boolean(given)} />
      </label>
      <label className="field">
        <span className="lbl">За что</span>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} placeholder="Выполнил план за октябрь" />
      </label>
    </Dialog>
  );
}

/** План на месяц: тонны и (по желанию) сумма. */
export function PlanDialog({ client, onClose, onDone }: { client: { id: string; name: string }; onClose: () => void; onDone: (note: string) => void }) {
  const { accessToken } = useAuth();
  const [month, setMonth] = useState(() => todayIso().slice(0, 7));
  const [tonnes, setTonnes] = useState("");
  const [amount, setAmount] = useState("");
  const { saving, error, run } = useSave(onDone);
  return (
    <Dialog
      title="План продаж"
      subtitle={client.name}
      onClose={onClose}
      saving={saving}
      error={error}
      submitLabel="Сохранить план"
      onSubmit={(e) => {
        e.preventDefault();
        if (!accessToken) return;
        void run(async () => {
          await api.setClientPlan(accessToken, client.id, month, { tonnes: Number(tonnes), amount: amount ? Number(amount) : null });
          return `План на ${month} для «${client.name}»: ${tonnes} т.`;
        }, "Не удалось сохранить план");
      }}
    >
      <div className="grid3" style={{ gap: 12 }}>
        <label className="field">
          <span className="lbl">Месяц</span>
          <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} required />
        </label>
        <label className="field">
          <span className="lbl">Тонн</span>
          <input className="input" type="number" min="0" step="0.001" value={tonnes} onChange={(e) => setTonnes(e.target.value)} required autoFocus />
        </label>
        <label className="field">
          <span className="lbl">Сумма (необяз.)</span>
          <input className="input" type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
      </div>
    </Dialog>
  );
}

/** Цена на период: один товар, одна цена, сразу для нескольких клиентов. */
export function PriceDialog({ preselected, onClose, onDone }: { preselected: string[]; onClose: () => void; onDone: (note: string) => void }) {
  const { accessToken } = useAuth();
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set(preselected));
  const [search, setSearch] = useState("");
  const [productId, setProductId] = useState("");
  const [price, setPrice] = useState("");
  const [from, setFrom] = useState(todayIso);
  const [to, setTo] = useState("");
  const [comment, setComment] = useState("");
  const { saving, error, run } = useSave(onDone);

  useEffect(() => {
    if (!accessToken) return;
    // a dealer's own customers buy through the dealer — prices are set on dealers and direct clients
    api.listClients(accessToken, { status: "ACTIVE" }).then((list) => setClients(list.filter((c) => !c.dealerId))).catch(() => undefined);
    api.listProducts(accessToken, { status: "ACTIVE", kind: "FINISHED" }).then(setProducts).catch(() => undefined);
  }, [accessToken]);

  const product = products.find((p) => p.id === productId);
  const listPrice = product?.prices[0] ? Number(product.prices[0].price) : null;
  const needle = search.trim().toLowerCase();
  const visible = clients.filter((c) => !needle || c.name.toLowerCase().includes(needle));
  const dealers = clients.filter((c) => c.clientType === "DEALER");
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };

  return (
    <Dialog
      title="Цена на период"
      subtitle="Одна цена на товар сразу для нескольких клиентов. Новые заказы этих клиентов в этот период возьмут её сами."
      onClose={onClose}
      saving={saving}
      error={error}
      submitLabel={chosen.size > 1 ? `Сохранить для ${chosen.size} клиентов` : "Сохранить"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!accessToken) return;
        void run(async () => {
          if (chosen.size === 0) throw new ApiError(400, "Отметьте хотя бы одного клиента");
          const result = await api.setClientPrices(accessToken, {
            clientIds: [...chosen],
            productId,
            price: Number(price),
            from,
            to: to || undefined,
            comment: comment || undefined,
          });
          return `Цена ${formatMoney(Number(price))} на «${product?.name}» сохранена для ${result.created} клиент(ов) с ${from.split("-").reverse().join(".")}${to ? ` по ${to.split("-").reverse().join(".")}` : ""}.`;
        }, "Не удалось сохранить цену");
      }}
    >
      <div className="grid2" style={{ gap: 12 }}>
        <label className="field">
          <span className="lbl">Товар</span>
          <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)} required>
            <option value="" disabled>
              Выберите товар
            </option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}, за {unitShort(p.unit)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="lbl">Цена{listPrice !== null ? ` (прайс ${formatMoney(listPrice)})` : ""}</span>
          <input className="input" type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required />
        </label>
        <label className="field">
          <span className="lbl">С даты</span>
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
        </label>
        <label className="field">
          <span className="lbl">По дату (пусто — пока не изменят)</span>
          <input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      <div className="field">
        <span className="lbl" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <span>Клиенты · выбрано {chosen.size}</span>
          <span style={{ display: "flex", gap: 6 }}>
            {dealers.length > 0 && (
              <button type="button" className="btn sm ghost" onClick={() => setChosen(new Set(dealers.map((d) => d.id)))}>
                Все дилеры ({dealers.length})
              </button>
            )}
            <button type="button" className="btn sm ghost" onClick={() => setChosen(new Set(visible.map((c) => c.id)))}>
              Все в списке
            </button>
            <button type="button" className="btn sm ghost" onClick={() => setChosen(new Set())}>
              Снять
            </button>
          </span>
        </span>
        <input className="input" placeholder="Найти клиента" value={search} onChange={(e) => setSearch(e.target.value)} style={{ height: 36 }} />
        <div className="col-filter-list" style={{ maxHeight: 200, border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: 4 }}>
          {visible.map((c) => (
            <label key={c.id} className="col-filter-option">
              <input type="checkbox" checked={chosen.has(c.id)} onChange={() => toggle(c.id)} />
              <span>{c.name}</span>
              <span className="small">{c.clientType === "DEALER" ? "дилер" : ""}</span>
            </label>
          ))}
          {visible.length === 0 && <span className="small">Никого не нашлось</span>}
        </div>
      </div>

      <label className="field">
        <span className="lbl">Комментарий</span>
        <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} placeholder="Осенние цены" />
      </label>
    </Dialog>
  );
}

/** Расход: на что, сколько, наличные или перечисление — без перехода на страницу «Расходы». */
export function ExpenseDialog({ onClose, onDone }: { onClose: () => void; onDone: (note: string) => void }) {
  const { accessToken } = useAuth();
  const [categories, setCategories] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"CASH" | "TRANSFER">("CASH");
  const [date, setDate] = useState("");
  const [comment, setComment] = useState("");
  const { saving, error, run } = useSave(onDone);
  useEffect(() => {
    if (!accessToken) return;
    api.listExpenseCategories(accessToken).then(setCategories).catch(() => undefined);
  }, [accessToken]);
  const suggestions = [...new Set([...categories, "Зарплата", "Топливо", "Электроэнергия", "Ремонт", "Транспорт", "Налоги", "Аренда", "Прочее"])];
  return (
    <Dialog
      title="Расход"
      subtitle="Всё, кроме оплаты сырья поставщику: зарплата, топливо, ремонт, налоги."
      onClose={onClose}
      saving={saving}
      error={error}
      submitLabel="Записать расход"
      onSubmit={(e) => {
        e.preventDefault();
        if (!accessToken) return;
        void run(async () => {
          await api.createExpense(accessToken, { category, amount: Number(amount), method, date: date || undefined, comment: comment || undefined });
          return `Расход «${category}» ${formatMoney(Number(amount))} записан (${method === "CASH" ? "из кассы" : "со счёта"}).`;
        }, "Не удалось записать расход");
      }}
    >
      <label className="field">
        <span className="lbl">На что</span>
        <input className="input" list="expense-cats" value={category} onChange={(e) => setCategory(e.target.value)} required maxLength={80} autoFocus placeholder="Зарплата" />
        <datalist id="expense-cats">
          {suggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
      <div className="grid2" style={{ gap: 12 }}>
        <label className="field">
          <span className="lbl">Сумма</span>
          <input className="input" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </label>
        <div className="field">
          <span className="lbl">Откуда</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="chip" aria-pressed={method === "CASH"} onClick={() => setMethod("CASH")}>
              Касса
            </button>
            <button type="button" className="chip" aria-pressed={method === "TRANSFER"} onClick={() => setMethod("TRANSFER")}>
              Счёт
            </button>
          </div>
        </div>
      </div>
      <div className="grid2" style={{ gap: 12 }}>
        <label className="field">
          <span className="lbl">Дата (если не сегодня)</span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">Комментарий</span>
          <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} />
        </label>
      </div>
    </Dialog>
  );
}

export type ClientAction = "order" | "payment" | "bonus" | "price" | "plan";

/** The buttons of the quick actions; which ones show depends on the user's rights. */
export function useClientActions() {
  const { can } = useAuth();
  return [
    { key: "order" as const, label: "Новый заказ", icon: Plus, allowed: can("orders.create") },
    { key: "payment" as const, label: "Оплата", icon: Banknote, allowed: can("finance.payment.create") },
    { key: "bonus" as const, label: "Бонус", icon: Gift, allowed: can("bonuses.accrue") },
    { key: "price" as const, label: "Цена", icon: Tag, allowed: can("products.price.edit") },
    { key: "plan" as const, label: "План", icon: CalendarRange, allowed: can("clients.plan.edit") },
  ].filter((a) => a.allowed);
}

/** The open dialog of a quick action, for one client. "order" navigates instead of opening one. */
export function ClientActionDialog({
  action,
  client,
  onClose,
  onDone,
}: {
  action: ClientAction | null;
  client: { id: string; name: string } | null;
  onClose: () => void;
  onDone: (note: string) => void;
}) {
  if (!action || !client) return null;
  if (action === "payment") return <PaymentDialog client={client} onClose={onClose} onDone={onDone} />;
  if (action === "bonus") return <BonusDialog client={client} onClose={onClose} onDone={onDone} />;
  if (action === "plan") return <PlanDialog client={client} onClose={onClose} onDone={onDone} />;
  if (action === "price") return <PriceDialog preselected={[client.id]} onClose={onClose} onDone={onDone} />;
  return null;
}

/** The quick-action buttons alone, for a page that keeps the open dialog itself (the client card
 * puts them in its header). "Новый заказ" is a link with the client already chosen. */
export function QuickActionButtons({ clientId, onPick, withOrder = true }: { clientId: string; onPick: (action: ClientAction) => void; withOrder?: boolean }) {
  const actions = useClientActions().filter((a) => withOrder || a.key !== "order");
  return (
    <>
      {actions.map((a) =>
        a.key === "order" ? (
          <Link key={a.key} href={`/orders/new?clientId=${clientId}`} className="btn pri">
            <a.icon size={16} aria-hidden /> {a.label}
          </Link>
        ) : (
          <button key={a.key} type="button" className="btn" onClick={() => onPick(a.key)}>
            <a.icon size={16} aria-hidden /> {a.label}
          </button>
        ),
      )}
    </>
  );
}

/** A row of quick-action buttons for one client (card header). */
export function ClientQuickActions({ client, onDone }: { client: { id: string; name: string }; onDone?: (note: string) => void }) {
  const actions = useClientActions();
  const [open, setOpen] = useState<ClientAction | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (actions.length === 0) return null;
  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
        {actions.map((a) =>
          a.key === "order" ? (
            <Link key={a.key} href={`/orders/new?clientId=${client.id}`} className="btn pri">
              <a.icon size={16} aria-hidden /> {a.label}
            </Link>
          ) : (
            <button key={a.key} type="button" className="btn" onClick={() => setOpen(a.key)}>
              <a.icon size={16} aria-hidden /> {a.label}
            </button>
          ),
        )}
        {note && <span className="small" style={{ color: "var(--success)" }}>{note}</span>}
      </div>
      <ClientActionDialog
        action={open}
        client={client}
        onClose={() => setOpen(null)}
        onDone={(message) => {
          setOpen(null);
          setNote(message);
          onDone?.(message);
        }}
      />
    </>
  );
}
