"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type DayPriceTable, type ProductRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { ClientPricePeriods } from "@/components/client-price-periods";
import { formatMoney, unitShort } from "@/lib/format";
import { byGrade } from "@/lib/grades";

/** Management's price list: every active product with its current price, changed in place.
 * Each change is a new row in the product's price history; orders already taken keep the price
 * they were taken at. */
export default function PricesPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  // the day's prices are typed straight into the list — prefilled with the current ones
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  // each client gets its own price every day: clients × marks, prefilled with the current prices
  const [table, setTable] = useState<DayPriceTable | null>(null);
  const [cells, setCells] = useState<Record<string, string>>({});
  const [clientQuery, setClientQuery] = useState("");
  const [showPeriods, setShowPeriods] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listProducts(accessToken, { kind: "FINISHED" })
      .then((list) => {
        const active = list.filter((p) => p.status === "ACTIVE");
        setProducts(active);
        setDrafts(Object.fromEntries(active.map((p) => [p.id, p.prices[0] ? String(Number(p.prices[0].price)) : ""])));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
    api
      .getDayPriceTable(accessToken)
      .then((t) => {
        setTable(t);
        const next: Record<string, string> = {};
        for (const c of t.clients) for (const p of t.products) {
          const v = c.prices[p.id]?.price;
          next[`${c.id}|${p.id}`] = v !== null && v !== undefined ? String(v) : "";
        }
        setCells(next);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось загрузить цены клиентов"));
  }, [accessToken]);

  useEffect(load, [load]);

  const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
  const enteredToday = products.length > 0 && products.every((p) => p.prices[0] && isToday(p.prices[0].effectiveFrom));
  const lastEntered = products.reduce<string | null>((max, p) => {
    const at = p.prices[0]?.effectiveFrom;
    return at && (!max || at > max) ? at : max;
  }, null);

  /** Client cells to write today: changed ones, and any own price not yet entered today. */
  function clientItems() {
    if (!table) return [];
    const items: { clientId: string; productId: string; price: number | null }[] = [];
    for (const c of table.clients) for (const p of table.products) {
      const cur = c.prices[p.id];
      const raw = cells[`${c.id}|${p.id}`] ?? "";
      const value = raw === "" ? null : Number(raw);
      if (value !== null && !(value > 0)) continue;
      const changed = (cur?.price ?? null) !== value;
      const notToday = value !== null && cur?.since !== table.today;
      if (changed || notToday) items.push({ clientId: c.id, productId: p.id, price: value });
    }
    return items;
  }

  const grades = table ? byGrade(table.products) : [];
  const gridProducts = grades.flatMap((g) => g.items.map((it, i) => ({ ...it, first: i === 0 })));

  const clientsToday = table ? table.clients.filter((c) => Object.values(c.prices).some((v) => v?.since === table.today)).length : 0;

  async function saveAll(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setError(null);
    setSavedNote(null);
    // a price unchanged since an earlier day is still written for today — the day's list is on record
    const toSave = products.filter((p) => {
      const value = Number(drafts[p.id]);
      if (!drafts[p.id] || !(value > 0)) return false;
      const current = p.prices[0];
      return !current || Number(current.price) !== value || !isToday(current.effectiveFrom);
    });
    const items = clientItems();
    if (toSave.length === 0 && items.length === 0) {
      setSavedNote("Цены не изменились — сохранять нечего.");
      return;
    }
    setIsSaving(true);
    try {
      for (const p of toSave) await api.addProductPrice(accessToken, p.id, Number(drafts[p.id]));
      if (items.length > 0) await api.setDayClientPrices(accessToken, items);
      const who = new Set(items.map((i) => i.clientId)).size;
      setSavedNote(
        `Цены на ${new Date().toLocaleDateString("ru-RU")} сохранены` +
          (toSave.length ? ` · общий прайс: ${toSave.length} марк.` : "") +
          (who ? ` · клиентов: ${who}` : "") +
          ". Новые заказы пойдут по ним.",
      );
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить цены");
      load();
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

  return (
    <main>
      <AppHeader
        title="Цены"
        hint="Каждое утро: в полях стоят вчерашние цены — поменяйте, что изменилось, и нажмите «Сохранить цены на сегодня» один раз, остальные запишутся на сегодня как есть. Общий прайс — для клиентов без своей цены; пустое поле у клиента — по общему прайсу. Новая цена сразу действует для новых заказов, уже созданные остаются по своей. Себестоимость нужна, чтобы на «Обзоре» считалась прибыль."
      />

      {error && <p className="neg">{error}</p>}
      {savedNote && <p className="small" style={{ marginBottom: 12 }}>{savedNote}</p>}

      <div>
        {/* the price inputs join this form by id — the cost cells keep their own small forms */}
        <form id="day-prices" onSubmit={saveAll} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 16px", margin: "4px 0 12px" }}>
          <div style={{ flex: "1 1 320px" }}>
            <h2 style={{ margin: "0 0 4px" }}>Цены на сегодня</h2>
            <p className="small" style={{ color: enteredToday ? "var(--success)" : "var(--warning)", margin: 0 }}>
              {enteredToday
                ? `Общий прайс внесён сегодня в ${new Date(lastEntered!).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`
                : `Общий прайс сегодня ещё не вносился${lastEntered ? ` (последний раз ${new Date(lastEntered).toLocaleDateString("ru-RU")})` : ""}`}
              {table && table.clients.length > 0 && ` · клиентов с ценой на сегодня: ${clientsToday} из ${table.clients.length}`}
            
            </p>
          </div>
          <button type="submit" className="btn pri" disabled={isSaving || products.length === 0}>
            {isSaving ? "Сохраняем..." : "Сохранить цены на сегодня"}
          </button>
        </form>
        <table className="tight">
          <thead>
            <tr>
              <th>Марка</th>
              <th>Упаковка</th>
              <th className="num">Цена за т, сум</th>
              <th>Было</th>
              <th className="num">Себестоимость</th>
              <th className="num">Наценка</th>
            </tr>
          </thead>
          <tbody>
            {byGrade(products).flatMap((g) =>
              g.items.map(({ product: p, bag }, i) => (
                <PriceRow
                  key={p.id}
                  product={p}
                  grade={i === 0 ? g.grade : null}
                  bag={bag}
                  draft={drafts[p.id] ?? ""}
                  onDraft={(v) => setDrafts((d) => ({ ...d, [p.id]: v }))}
                  onCostSaved={load}
                />
              )),
            )}
            {products.length === 0 && !error && (
              <tr>
                <td colSpan={6}>Товаров пока нет</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {table && table.clients.length > 0 && (
        <section style={{ marginTop: 28 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 16px", marginBottom: 10 }}>
            <div style={{ flex: "1 1 320px" }}>
              <h2 style={{ margin: "0 0 4px" }}>Цены клиентов на сегодня</h2>
              <p className="small" style={{ margin: 0 }}>Пустое поле — по общему прайсу.</p>
            </div>
            <input
              className="input"
              type="search"
              placeholder="Найти клиента"
              value={clientQuery}
              onChange={(e) => setClientQuery(e.target.value)}
              style={{ flex: "0 1 240px" }}
            />
            <button type="submit" form="day-prices" className="btn pri" disabled={isSaving}>
              {isSaving ? "Сохраняем..." : "Сохранить цены на сегодня"}
            </button>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tight day-prices">
              <thead>
                <tr>
                  <th rowSpan={2}>Клиент</th>
                  {grades.map((g) => (
                    <th key={g.grade} colSpan={g.items.length} style={{ textAlign: "center", borderLeft: "1px solid var(--line)" }}>
                      {g.grade}
                    </th>
                  ))}
                  <th rowSpan={2}>Сегодня</th>
                </tr>
                <tr>
                  {gridProducts.map(({ product: p, bag, first }) => (
                    <th key={p.id} className="num" style={first ? { borderLeft: "1px solid var(--line)" } : undefined}>
                      {bag ? "мешки" : "россыпь"}
                      <div className="small" style={{ fontWeight: 400 }}>общий {drafts[p.id] ? formatMoney(Number(drafts[p.id])) : "—"}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.clients
                  .filter((c) => !clientQuery.trim() || c.name.toLowerCase().includes(clientQuery.trim().toLowerCase()))
                  .map((c) => {
                    const today = Object.values(c.prices).some((v) => v?.since === table.today);
                    const ownPrice = Object.values(c.prices).some((v) => v && v.price !== null);
                    return (
                      <tr key={c.id}>
                        <td>
                          <Link href={`/clients/${c.id}`}>{c.name}</Link>
                        </td>
                        {gridProducts.map(({ product: p, first }) => {
                          const key = `${c.id}|${p.id}`;
                          const cur = c.prices[p.id]?.price ?? null;
                          const raw = cells[key] ?? "";
                          const changed = (raw === "" ? null : Number(raw)) !== cur;
                          return (
                            <td key={p.id} className="num" style={first ? { borderLeft: "1px solid var(--line)" } : undefined}>
                              <input
                                className="input"
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="0.01"
                                form="day-prices"
                                value={raw}
                                placeholder={drafts[p.id] ? `общий` : ""}
                                onChange={(e) => setCells((x) => ({ ...x, [key]: e.target.value }))}
                                aria-label={`${c.name}, ${p.name}`}
                                style={{ width: 104, textAlign: "right", borderColor: changed ? "var(--accent)" : undefined }}
                              />
                            </td>
                          );
                        })}
                        <td className="small" style={{ color: today ? "var(--success)" : undefined, whiteSpace: "nowrap" }}>{today ? "внесено" : ownPrice ? "не внесено" : "по общему"}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* prices set ahead for a period are rare next to the daily entry — one click away */}
      <div style={{ marginTop: 28 }}>
        <button type="button" className="btn sm ghost" style={{ paddingLeft: 0 }} aria-expanded={showPeriods} onClick={() => setShowPeriods((v) => !v)}>
          {showPeriods ? "Скрыть цены на период" : "Цены клиентов на период вперёд"}
        </button>
        {showPeriods && (
          <div style={{ marginTop: 12 }}>
            <ClientPricePeriods />
          </div>
        )}
      </div>
    </main>
  );
}

function PriceRow({
  product,
  grade,
  bag,
  draft,
  onDraft,
  onCostSaved,
}: {
  product: ProductRecord;
  /** the grade's name on its first row only — the second (мешки) row stays under it */
  grade: string | null;
  bag: boolean;
  draft: string;
  onDraft: (v: string) => void;
  onCostSaved: () => void;
}) {
  const current = product.prices[0];
  const was = current ? Number(current.price) : null;
  const changed = draft !== "" && was !== null && Number(draft) !== was;

  return (
    <tr>
      <td style={grade ? undefined : { borderTop: "none" }}>
        {grade && <strong>{grade}</strong>}
      </td>
      <td>
        <Link href={`/products/${product.id}`}>{bag ? "мешки" : "россыпь"}</Link>
        {/* «M500» typed with a Latin M is a different word for search and sorting than «М500» */}
        {/[A-Za-z]/.test(product.name) && /[А-Яа-яЁё]/.test(product.name) && (
          <div className="small" style={{ color: "var(--warning)" }}>
            в названии смешаны латинские и русские буквы — поиск «{product.name.replace(/[A-Za-z]/g, (ch) => ({ M: "М", A: "А", B: "В", C: "С", E: "Е", H: "Н", K: "К", O: "О", P: "Р", T: "Т", X: "Х" })[ch] ?? ch)}» его может не найти
          </div>
        )}
        {unitShort(product.unit) !== "т" && <div className="small">за {unitShort(product.unit)}</div>}
      </td>
      <td className="num">
        <input
          className="input"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          form="day-prices"
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          aria-label={`Цена ${product.name}`}
          style={{ width: 150, textAlign: "right", fontWeight: 600, borderColor: changed ? "var(--accent)" : undefined }}
        />
        {changed && Number(draft) > 0 && <div className="small">{formatMoney(Number(draft))}</div>}
      </td>
      <td className="small">
        {current ? (
          <>
            {formatMoney(Number(current.price))}
            <div>с {new Date(current.effectiveFrom).toLocaleDateString("ru-RU")}</div>
          </>
        ) : (
          "—"
        )}
      </td>
      <CostCells product={product} onSaved={onCostSaved} />
    </tr>
  );
}

/** Себестоимость of one unit — what profit on Обзор is counted against — and the markup it gives. */
function CostCells({ product, onSaved }: { product: ProductRecord; onSaved: () => void }) {
  const { accessToken } = useAuth();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cost = product.costPrice !== null ? Number(product.costPrice) : null;
  const price = product.prices[0] ? Number(product.prices[0].price) : null;
  const markup = cost && price ? Math.round(((price - cost) / cost) * 1000) / 10 : null;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || draft === null) return;
    setError(null);
    try {
      await api.setCostPrice(accessToken, product.id, draft === "" ? null : Number(draft));
      setDraft(null);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить");
    }
  }

  return (
    <>
      <td className="num">
        {draft === null ? (
          <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
            {cost !== null ? formatMoney(cost) : <span className="small">не указана</span>}
            <button type="button" className="btn sm ghost" onClick={() => setDraft(cost !== null ? String(cost) : "")}>
              {cost !== null ? "Изменить" : "Указать"}
            </button>
          </span>
        ) : (
          <form onSubmit={save} style={{ display: "inline-flex", gap: 6 }}>
            <input className="input" type="number" min="0" step="0.01" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus style={{ width: 120, textAlign: "right" }} />
            <button type="submit" className="btn sm pri">
              OK
            </button>
            <button type="button" className="btn sm ghost" onClick={() => setDraft(null)}>
              ✕
            </button>
          </form>
        )}
        {error && <div className="small neg">{error}</div>}
      </td>
      <td className="num">{markup !== null ? <span className={markup < 0 ? "neg" : undefined}>{markup}%</span> : "—"}</td>
    </>
  );
}
