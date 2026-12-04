"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ClientPricePeriod, type SalesPlanRow } from "@/lib/api-client";
import { PriceDialog } from "@/components/client-actions";
import { formatMoney, formatQuantity, unitShort } from "@/lib/format";

const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
export const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** A client's monthly sales plan and how it is going — what management sets for a dealer. */
export function ClientSalesPlan({ clientId }: { clientId: string }) {
  const { accessToken, can } = useAuth();
  const canEdit = can("clients.plan.edit");
  const [rows, setRows] = useState<SalesPlanRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [tonnes, setTonnes] = useState("");
  const [amount, setAmount] = useState("");
  const [comment, setComment] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .getClientPlans(accessToken, clientId, 6)
      .then(setRows)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось загрузить план"));
  }, [accessToken, clientId]);

  useEffect(load, [load]);

  function edit(row: SalesPlanRow) {
    setEditing(row.month);
    setTonnes(row.planTonnes !== null ? String(row.planTonnes) : "");
    setAmount(row.planAmount !== null ? String(row.planAmount) : "");
    setComment(row.comment ?? "");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || !editing) return;
    setError(null);
    try {
      await api.setClientPlan(accessToken, clientId, editing, { tonnes: Number(tonnes), amount: amount ? Number(amount) : null, comment: comment || undefined });
      setEditing(null);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить план");
    }
  }

  const current = rows?.[0];

  return (
    <section className="card" style={{ marginBottom: 32 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <h2>План продаж</h2>
        {canEdit && current && editing === null && (
          <button type="button" className="btn sm" onClick={() => edit(current)}>
            {current.planTonnes !== null ? "Изменить план на месяц" : "Поставить план на месяц"}
          </button>
        )}
      </div>

      {error && <p className="neg">{error}</p>}
      {!rows && !error && <p className="small">Загрузка...</p>}

      {current && (
        <div style={{ marginBottom: 16 }}>
          <div className="small">{monthName(current.month)}</div>
          {current.planTonnes !== null ? (
            <>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>
                {formatQuantity(current.factTonnes)} т из {formatQuantity(current.planTonnes)} т · {Math.round(current.percent ?? 0)}%
              </div>
              <div className="meter" style={{ height: 10 }}>
                <i style={{ width: `${Math.min(current.percent ?? 0, 100)}%`, background: (current.percent ?? 0) >= 100 ? "var(--success)" : undefined }} />
              </div>
              <div className="small" style={{ marginTop: 6 }}>
                {(current.percent ?? 0) >= 100
                  ? "План выполнен"
                  : `Осталось ${formatQuantity(Math.max(current.planTonnes - current.factTonnes, 0))} т`}
                {current.planAmount !== null && ` · по сумме ${formatMoney(current.factAmount)} из ${formatMoney(current.planAmount)}`}
                {current.comment && ` · ${current.comment}`}
              </div>
            </>
          ) : (
            <div className="small" style={{ marginTop: 4 }}>
              План не поставлен. Отгружено в этом месяце: {formatQuantity(current.factTonnes)} т на {formatMoney(current.factAmount)}.
            </div>
          )}
        </div>
      )}

      {editing && (
        <form onSubmit={save} style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap", padding: 16, marginBottom: 16, borderRadius: "var(--radius-lg)", background: "var(--surface-2)" }}>
          <div className="lbl" style={{ width: "100%" }}>План на {monthName(editing)}</div>
          <label className="field" style={{ flex: "0 1 150px" }}>
            <span className="lbl">Тонн</span>
            <input className="input" type="number" min="0" step="0.001" value={tonnes} onChange={(e) => setTonnes(e.target.value)} required autoFocus />
          </label>
          <label className="field" style={{ flex: "0 1 180px" }}>
            <span className="lbl">Сумма (необязательно)</span>
            <input className="input" type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className="field" style={{ flex: "1 1 200px" }}>
            <span className="lbl">Комментарий</span>
            <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} />
          </label>
          <button type="submit" className="btn pri">
            Сохранить
          </button>
          <button type="button" className="btn ghost" onClick={() => setEditing(null)}>
            Отмена
          </button>
        </form>
      )}

      {rows && rows.length > 1 && (
        <button type="button" className="btn sm ghost" style={{ paddingLeft: 0 }} onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}>
          {showHistory ? "Скрыть прошлые месяцы" : "Прошлые месяцы"}
        </button>
      )}
      {rows && rows.length > 1 && showHistory && (
        <table className="tight" style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>Месяц</th>
              <th className="num">План, т</th>
              <th className="num">Факт, т</th>
              <th className="num">Выполнение</th>
              <th className="num">Сумма отгрузок</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month}>
                <td>{monthName(r.month)}</td>
                <td className="num">{r.planTonnes !== null ? formatQuantity(r.planTonnes) : "—"}</td>
                <td className="num">{formatQuantity(r.factTonnes)}</td>
                <td className="num">
                  {r.percent !== null ? (
                    <strong className={r.percent >= 100 ? undefined : r.month === rows[0].month ? undefined : "neg"} style={r.percent >= 100 ? { color: "var(--success)" } : undefined}>
                      {Math.round(r.percent)}%
                    </strong>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="num">{formatMoney(r.factAmount)}</td>
                {canEdit && (
                  <td className="num">
                    <button type="button" className="btn sm ghost" onClick={() => edit(r)}>
                      {r.planTonnes !== null ? "Изменить" : "Поставить"}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** The client's prices by period: what is in force now, what comes next, what ended. */
export function ClientPrices({ clientId }: { clientId: string }) {
  const { accessToken, can } = useAuth();
  const canEdit = can("products.price.edit");
  const [rows, setRows] = useState<ClientPricePeriod[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listClientPricePeriods(accessToken, { clientId })
      .then(setRows)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось загрузить цены"));
  }, [accessToken, clientId]);

  useEffect(load, [load]);

  async function remove(id: string) {
    if (!accessToken) return;
    try {
      await api.deleteClientPricePeriod(accessToken, id);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось удалить");
    }
  }

  const shown = (rows ?? []).filter((r) => showPast || r.state !== "past");
  const pastCount = (rows ?? []).filter((r) => r.state === "past").length;
  const dd = (d: string) => d.split("-").reverse().join(".");

  return (
    <section className="card" style={{ marginBottom: 32 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 4 }}>
        <h2>Цены для клиента</h2>
        {canEdit && (
          <button type="button" className="btn sm" onClick={() => setDialog(true)}>
            Цена на период
          </button>
        )}
      </div>
      <p className="small" style={{ marginBottom: 12 }}>
        В новых заказах этого клиента цена подставляется сама — та, что действует в день заказа. Нет своей цены — берётся общий прайс.
      </p>
      {note && <p className="small" style={{ color: "var(--success)", marginBottom: 8 }}>{note}</p>}
      {error && <p className="neg">{error}</p>}
      {!rows && !error && <p className="small">Загрузка...</p>}
      {rows && shown.length === 0 && <p className="small">Своих цен нет — клиент покупает по общему прайсу.</p>}
      {shown.length > 0 && (
        <table className="tight">
          <thead>
            <tr>
              <th>Товар</th>
              <th className="num">Цена</th>
              <th>Период</th>
              <th>Сейчас</th>
              <th>Комментарий</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} style={r.state === "past" ? { opacity: 0.6 } : undefined}>
                <td>
                  {r.productName}
                  <div className="small">за {unitShort(r.unit)}</div>
                </td>
                <td className="num">
                  <strong>{r.price !== null ? formatMoney(r.price) : "прайс"}</strong>
                </td>
                <td>
                  с {dd(r.from)}
                  {r.to ? ` по ${dd(r.to)}` : " — бессрочно"}
                </td>
                <td>{r.state === "active" ? "действует" : r.state === "future" ? "начнётся" : "закончилась"}</td>
                <td style={{ whiteSpace: "normal" }}>{r.comment ?? ""}</td>
                {canEdit && (
                  <td className="num">
                    <button type="button" className="btn sm ghost" onClick={() => remove(r.id)} title="Удалить ошибочную запись">
                      Удалить
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pastCount > 0 && (
        <button type="button" className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => setShowPast((v) => !v)}>
          {showPast ? "Скрыть закончившиеся" : `Показать закончившиеся (${pastCount})`}
        </button>
      )}
      {dialog && (
        <PriceDialog
          preselected={[clientId]}
          onClose={() => setDialog(false)}
          onDone={(message) => {
            setDialog(false);
            setNote(message);
            load();
          }}
        />
      )}
    </section>
  );
}
