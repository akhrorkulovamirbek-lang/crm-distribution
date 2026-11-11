"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, MONEY_METHOD_LABELS, type MoneyMethod, type ProductRecord, type SupplierRecord, type SupplierTransactionRecord, type WarehouseRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";

/** Today as YYYY-MM-DD in the browser's zone — the latest date the date picker allows. */
function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function BalanceText({ value }: { value: number }) {
  if (value > 0) return <strong className="neg">Мы должны {formatMoney(value)}</strong>;
  if (value < 0) return <strong style={{ color: "var(--success)" }}>Наша предоплата {formatMoney(-value)}</strong>;
  return <span className="small">Расчёты закрыты</span>;
}

/** Raw-material suppliers: what came in, what we paid, and who owes whom. */
export default function SuppliersPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const canEdit = can("suppliers.edit");

  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", inn: "", phone: "", supplies: "" });
  const [createError, setCreateError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // сырьё and warehouses, so a purchase can go straight into stock
  const [rawProducts, setRawProducts] = useState<ProductRecord[]>([]);
  // our own product, for paying a supplier with cement
  const [finishedProducts, setFinishedProducts] = useState<ProductRecord[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listSuppliers(accessToken)
      .then(setSuppliers)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  useEffect(load, [load]);

  useEffect(() => {
    if (!accessToken || !canEdit) return;
    api.listProducts(accessToken, { status: "ACTIVE", kind: "RAW" }).then(setRawProducts).catch(() => undefined);
    api.listProducts(accessToken, { status: "ACTIVE", kind: "FINISHED" }).then(setFinishedProducts).catch(() => undefined);
    api.listWarehouses(accessToken).then(setWarehouses).catch(() => undefined);
  }, [accessToken, canEdit]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setCreateError(null);
    try {
      await api.createSupplier(accessToken, {
        name: form.name,
        inn: form.inn || undefined,
        phone: form.phone || undefined,
        supplies: form.supplies || undefined,
      });
      setForm({ name: "", inn: "", phone: "", supplies: "" });
      setShowCreate(false);
      load();
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Не удалось добавить поставщика");
    }
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const weOwe = suppliers.reduce((sum, s) => sum + Math.max(s.balance, 0), 0);
  const prepaid = suppliers.reduce((sum, s) => sum + Math.max(-s.balance, 0), 0);

  return (
    <main>
      <AppHeader
        title="Поставщики"
        subtitle={`Мы должны: ${formatMoney(weOwe)} · наши предоплаты: ${formatMoney(prepaid)}`}
        hint="Пришло сырьё — нажмите «Приход сырья»: наш долг поставщику вырастет. Заплатили — «Оплата»: долг уменьшится. Рассчитались цементом — «Оплата цементом»: цемент спишется со склада, долг уменьшится. Если заплатили больше, чем получили, это предоплата."
      />

      {canEdit && (
        <div className="toolbar">
          <button className="btn pri" onClick={() => setShowCreate((v) => !v)}>
            Добавить поставщика
          </button>
        </div>
      )}

      {showCreate && (
        <form onSubmit={create} className="card" style={{ display: "flex", gap: 14, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 20 }}>
          <label className="field" style={{ flex: "1 1 220px" }}>
            <span className="lbl">Название</span>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={200} />
          </label>
          <label className="field" style={{ flex: "1 1 200px" }}>
            <span className="lbl">Что поставляет</span>
            <input className="input" value={form.supplies} onChange={(e) => setForm({ ...form, supplies: e.target.value })} placeholder="клинкер, гипс, мешки" maxLength={200} />
          </label>
          <label className="field" style={{ flex: "0 1 150px" }}>
            <span className="lbl">ИНН</span>
            <input className="input" value={form.inn} onChange={(e) => setForm({ ...form, inn: e.target.value })} maxLength={20} />
          </label>
          <label className="field" style={{ flex: "0 1 170px" }}>
            <span className="lbl">Телефон</span>
            <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={40} />
          </label>
          <button type="submit" className="btn pri">
            Сохранить
          </button>
          {createError && <p className="neg" style={{ width: "100%" }}>{createError}</p>}
        </form>
      )}

      {error && <p className="neg">{error}</p>}

      {suppliers.length === 0 && !error ? (
        <p className="small">Поставщиков пока нет.</p>
      ) : (
        <div style={{ display: "grid", gap: 14 }}>
          {suppliers.map((s) => (
            <SupplierCard key={s.id} supplier={s} rawProducts={rawProducts} finishedProducts={finishedProducts} warehouses={warehouses} canEdit={canEdit} open={openId === s.id} onToggle={() => setOpenId(openId === s.id ? null : s.id)} onChanged={load} />
          ))}
        </div>
      )}
    </main>
  );
}

function SupplierCard({
  supplier,
  rawProducts,
  finishedProducts,
  warehouses,
  canEdit,
  open,
  onToggle,
  onChanged,
}: {
  supplier: SupplierRecord;
  rawProducts: ProductRecord[];
  finishedProducts: ProductRecord[];
  warehouses: WarehouseRecord[];
  canEdit: boolean;
  open: boolean;
  onToggle: () => void;
  onChanged: () => void;
}) {
  const { accessToken } = useAuth();
  const [mode, setMode] = useState<"none" | "purchase" | "payment" | "goods" | "adjust" | "edit">("none");
  const [goodsPrice, setGoodsPrice] = useState("");
  const [date, setDate] = useState("");
  // correction: +1 — we owe more, −1 — we owe less
  const [direction, setDirection] = useState<1 | -1>(-1);
  const [edit, setEdit] = useState({ name: "", supplies: "", inn: "", phone: "" });
  const [history, setHistory] = useState<SupplierTransactionRecord[] | null>(null);
  const [amount, setAmount] = useState("");
  const [material, setMaterial] = useState("");
  const [productId, setProductId] = useState("");
  const [warehouseId, setWarehouseId] = useState(warehouses.length === 1 ? warehouses[0].id : "");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("тонна");
  const [method, setMethod] = useState<MoneyMethod>("TRANSFER");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const loadHistory = useCallback(() => {
    if (!accessToken) return;
    api.listSupplierTransactions(accessToken, supplier.id).then(setHistory).catch(() => setHistory([]));
  }, [accessToken, supplier.id]);

  useEffect(() => {
    if (open) loadHistory();
  }, [open, loadHistory]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setError(null);
    setIsSaving(true);
    try {
      if (mode === "edit") {
        await api.updateSupplier(accessToken, supplier.id, edit);
      } else if (mode === "adjust") {
        await api.adjustSupplier(accessToken, supplier.id, { amount: direction * Number(amount), date: date || undefined, comment });
      } else if (mode === "goods") {
        await api.paySupplierWithGoods(accessToken, supplier.id, {
          productId,
          warehouseId: warehouseId || (warehouses.length === 1 ? warehouses[0].id : ""),
          quantity: Number(quantity),
          price: Number(goodsPrice),
          date: date || undefined,
          comment: comment || undefined,
        });
      } else if (mode === "purchase") {
        await api.recordPurchase(accessToken, supplier.id, {
          date: date || undefined,
          amount: Number(amount),
          material: productId ? undefined : material || undefined,
          quantity: quantity ? Number(quantity) : undefined,
          unit: quantity && !productId ? unit : undefined,
          productId: productId || undefined,
          warehouseId: productId ? warehouseId || (warehouses.length === 1 ? warehouses[0].id : undefined) : undefined,
          comment: comment || undefined,
        });
      } else {
        await api.paySupplier(accessToken, supplier.id, { amount: Number(amount), method, date: date || undefined, comment: comment || undefined });
      }
      setAmount("");
      setQuantity("");
      setGoodsPrice("");
      setProductId("");
      setComment("");
      setDate("");
      setMode("none");
      onChanged();
      if (open) loadHistory();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="card">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
        <div>
          <h2 style={{ fontSize: 18 }}>{supplier.name}</h2>
          <div className="small">{[supplier.supplies, supplier.inn && `ИНН ${supplier.inn}`, supplier.phone].filter(Boolean).join(" · ") || "—"}</div>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <BalanceText value={supplier.balance} />
          {canEdit && (
            <>
              <button className="btn sm" onClick={() => setMode(mode === "purchase" ? "none" : "purchase")}>
                Приход сырья
              </button>
              <button className="btn sm" onClick={() => setMode(mode === "payment" ? "none" : "payment")}>
                Оплата
              </button>
              <button
                className="btn sm"
                onClick={() => {
                  setProductId("");
                  setError(null);
                  setMode(mode === "goods" ? "none" : "goods");
                }}
              >
                Оплата цементом
              </button>
              <button className="btn sm ghost" onClick={() => setMode(mode === "adjust" ? "none" : "adjust")}>
                Корректировка
              </button>
              <button
                className="btn sm ghost"
                onClick={() => {
                  setEdit({ name: supplier.name, supplies: supplier.supplies ?? "", inn: supplier.inn ?? "", phone: supplier.phone ?? "" });
                  setError(null);
                  setMode(mode === "edit" ? "none" : "edit");
                }}
              >
                Изменить
              </button>
            </>
          )}
          <button className="btn sm ghost" onClick={onToggle}>
            {open ? "Скрыть историю" : "История"}
          </button>
        </div>
      </div>

      {mode === "edit" && (
        <form onSubmit={submit} style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap", marginTop: 16, padding: 16, borderRadius: "var(--radius-lg)", background: "var(--surface-2)" }}>
          <label className="field" style={{ flex: "1 1 220px" }}>
            <span className="lbl">Название</span>
            <input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required maxLength={200} />
          </label>
          <label className="field" style={{ flex: "1 1 200px" }}>
            <span className="lbl">Что поставляет</span>
            <input className="input" value={edit.supplies} onChange={(e) => setEdit({ ...edit, supplies: e.target.value })} maxLength={200} />
          </label>
          <label className="field" style={{ flex: "0 1 150px" }}>
            <span className="lbl">ИНН</span>
            <input className="input" value={edit.inn} onChange={(e) => setEdit({ ...edit, inn: e.target.value })} maxLength={20} />
          </label>
          <label className="field" style={{ flex: "0 1 170px" }}>
            <span className="lbl">Телефон</span>
            <input className="input" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} maxLength={40} />
          </label>
          <button type="submit" disabled={isSaving} className="btn pri">
            Сохранить
          </button>
          {error && <p className="neg" style={{ width: "100%" }}>{error}</p>}
        </form>
      )}

      {mode !== "none" && mode !== "edit" && (
        <form onSubmit={submit} style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap", marginTop: 16, padding: 16, borderRadius: "var(--radius-lg)", background: "var(--surface-2)" }}>
          {mode === "adjust" && (
            <>
              <p className="small" style={{ width: "100%", margin: 0 }}>
                Ошиблись в приходе или оплате? Старые записи не меняются — добавьте корректировку на разницу и напишите причину.
              </p>
              <label className="field" style={{ flex: "1 1 220px" }}>
                <span className="lbl">Что меняем</span>
                <select className="select" value={direction} onChange={(e) => setDirection(Number(e.target.value) as 1 | -1)}>
                  <option value={-1}>Мы должны меньше</option>
                  <option value={1}>Мы должны больше</option>
                </select>
              </label>
            </>
          )}
          {mode === "goods" && (
            <>
              <p className="small" style={{ width: "100%", margin: 0 }}>
                Отдали поставщику наш цемент вместо денег: он спишется со склада, а наш долг поставщику уменьшится на количество × цену. В кассе это не отразится.
              </p>
              <label className="field" style={{ flex: "1 1 200px" }}>
                <span className="lbl">Товар</span>
                <select
                  className="select"
                  value={productId}
                  onChange={(e) => {
                    setProductId(e.target.value);
                    const p = finishedProducts.find((x) => x.id === e.target.value);
                    setGoodsPrice(p?.prices[0] ? String(Number(p.prices[0].price)) : "");
                  }}
                  required
                >
                  <option value="" disabled>
                    Выберите товар
                  </option>
                  {finishedProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}, {p.unit}
                    </option>
                  ))}
                </select>
              </label>
              {warehouses.length > 1 && (
                <label className="field" style={{ flex: "0 1 160px" }}>
                  <span className="lbl">С какого склада</span>
                  <select className="select" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required>
                    <option value="" disabled>
                      Склад
                    </option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="field" style={{ flex: "0 1 120px" }}>
                <span className="lbl">Количество</span>
                <input className="input" type="number" min="0.001" step="0.001" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
              </label>
              <label className="field" style={{ flex: "0 1 140px" }}>
                <span className="lbl">Цена за единицу</span>
                <input className="input" type="number" min="0.01" step="0.01" value={goodsPrice} onChange={(e) => setGoodsPrice(e.target.value)} required />
              </label>
              <div className="field" style={{ flex: "0 1 150px" }}>
                <span className="lbl">Сумма</span>
                <strong style={{ lineHeight: "40px" }}>{Number(quantity) > 0 && Number(goodsPrice) > 0 ? formatMoney(Number(quantity) * Number(goodsPrice)) : "—"}</strong>
              </div>
            </>
          )}
          {mode === "purchase" && (
            <>
              <label className="field" style={{ flex: "1 1 180px" }}>
                <span className="lbl">Сырьё на склад</span>
                <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">— не на склад (услуга, прочее)</option>
                  {rawProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}, {p.unit}
                    </option>
                  ))}
                </select>
              </label>
              {productId ? (
                warehouses.length > 1 && (
                  <label className="field" style={{ flex: "0 1 160px" }}>
                    <span className="lbl">На какой склад</span>
                    <select className="select" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required>
                      <option value="" disabled>
                        Склад
                      </option>
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )
              ) : (
                <label className="field" style={{ flex: "1 1 140px" }}>
                  <span className="lbl">Что пришло</span>
                  <input className="input" value={material} onChange={(e) => setMaterial(e.target.value)} placeholder="электроэнергия" maxLength={120} />
                </label>
              )}
              <label className="field" style={{ flex: "0 1 120px" }}>
                <span className="lbl">Количество</span>
                <input className="input" type="number" min="0.001" step="0.001" value={quantity} onChange={(e) => setQuantity(e.target.value)} required={Boolean(productId)} />
              </label>
              {!productId && (
                <label className="field" style={{ flex: "0 1 100px" }}>
                  <span className="lbl">Ед.</span>
                  <input className="input" value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={20} />
                </label>
              )}
            </>
          )}
          {mode !== "goods" && (
            <label className="field" style={{ flex: "0 1 160px" }}>
              <span className="lbl">{mode === "payment" ? "Сколько заплатили" : "Сумма"}</span>
              <input className="input" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </label>
          )}
          <label className="field" style={{ flex: "0 1 160px" }}>
            <span className="lbl">Дата</span>
            <input className="input" type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} title="Пусто — сегодня" />
          </label>
          {mode === "payment" && (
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
          )}
          <label className="field" style={{ flex: "1 1 180px" }}>
            <span className="lbl">{mode === "adjust" ? "Причина" : "Комментарий"}</span>
            <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} required={mode === "adjust"} />
          </label>
          <button type="submit" disabled={isSaving} className="btn pri">
            {mode === "purchase" ? "Записать приход" : mode === "payment" ? "Записать оплату" : mode === "goods" ? "Записать оплату цементом" : "Записать корректировку"}
          </button>
          {error && <p className="neg" style={{ width: "100%" }}>{error}</p>}
        </form>
      )}

      {open && (
        <div style={{ marginTop: 16 }}>
          {history === null ? (
            <p className="small">Загрузка...</p>
          ) : history.length === 0 ? (
            <p className="small">Операций пока нет.</p>
          ) : (
            <table className="tight">
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Операция</th>
                  <th>Что / способ</th>
                  <th className="num">Сумма</th>
                  <th>Комментарий</th>
                </tr>
              </thead>
              <tbody>
                {history.map((t) => {
                  const value = Number(t.amount);
                  return (
                    <tr key={t.id}>
                      <td>{formatDateTime(t.date)}</td>
                      <td>{t.type === "PURCHASE" ? "Приход сырья" : t.type === "PAYMENT" ? (t.method === "GOODS" ? "Оплата цементом" : "Оплата") : "Корректировка"}</td>
                      <td>
                        {t.type === "PURCHASE" || t.method === "GOODS"
                          ? [t.material, t.quantity && `${formatQuantity(Number(t.quantity))} ${t.unit ?? ""}`].filter(Boolean).join(", ") || "—"
                          : t.method
                            ? MONEY_METHOD_LABELS[t.method]
                            : "—"}
                      </td>
                      <td className="num">
                        <strong className={value > 0 ? "neg" : undefined} style={value < 0 ? { color: "var(--success)" } : undefined}>
                          {value > 0 ? "+" : "−"}
                          {formatMoney(Math.abs(value))}
                        </strong>
                      </td>
                      <td style={{ whiteSpace: "normal" }}>{t.comment ?? ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
