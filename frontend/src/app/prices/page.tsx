"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ProductRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { formatMoney } from "@/lib/format";

/** Management's price list: every active product with its current price, changed in place.
 * Each change is a new row in the product's price history; orders already taken keep the price
 * they were taken at. */
export default function PricesPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listProducts(accessToken, { kind: "FINISHED" })
      .then((list) => setProducts(list.filter((p) => p.status === "ACTIVE")))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  useEffect(load, [load]);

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
        subtitle={`Товаров: ${products.length}`}
        hint="Новая цена сразу действует для новых заказов. Уже созданные заказы остаются по той цене, по которой их оформили. Себестоимость нужна, чтобы на «Обзоре» считалась прибыль."
      />

      {error && <p className="neg">{error}</p>}
      {savedNote && <p className="small" style={{ marginBottom: 12 }}>{savedNote}</p>}

      <table className="tight">
        <thead>
          <tr>
            <th>Товар</th>
            <th>Ед.</th>
            <th className="num">Цена</th>
            <th>Действует с</th>
            <th />
            <th className="num">Себестоимость</th>
            <th className="num">Наценка</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <PriceRow
              key={p.id}
              product={p}
              onSaved={(price) => {
                setSavedNote(`«${p.name}»: новая цена ${formatMoney(price)} сохранена.`);
                load();
              }}
            />
          ))}
          {products.length === 0 && !error && (
            <tr>
              <td colSpan={7}>Товаров пока нет</td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}

function PriceRow({ product, onSaved }: { product: ProductRecord; onSaved: (price: number) => void }) {
  const { accessToken } = useAuth();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const current = product.prices[0];

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || draft === null) return;
    setError(null);
    setIsSaving(true);
    try {
      await api.addProductPrice(accessToken, product.id, Number(draft));
      const price = Number(draft);
      setDraft(null);
      onSaved(price);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить цену");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <tr>
      <td>
        <Link href={`/products/${product.id}`}>{product.name}</Link>
        <div className="small">{product.sku}</div>
      </td>
      <td>{product.unit}</td>
      <td className="num">
        {draft === null ? (
          <strong>{current ? formatMoney(Number(current.price)) : "—"}</strong>
        ) : (
          <form id={`price-${product.id}`} onSubmit={save}>
            <input className="input" type="number" min="0" step="0.01" value={draft} onChange={(e) => setDraft(e.target.value)} required autoFocus style={{ width: 130, textAlign: "right" }} />
          </form>
        )}
      </td>
      <td>{current ? new Date(current.effectiveFrom).toLocaleDateString("ru-RU") : "—"}</td>
      <td className="num">
        {draft === null ? (
          <button type="button" onClick={() => setDraft(current ? String(Number(current.price)) : "")} className="btn sm">
            Изменить
          </button>
        ) : (
          <span style={{ display: "inline-flex", gap: 6 }}>
            <button type="submit" form={`price-${product.id}`} disabled={isSaving} className="btn sm pri">
              Сохранить
            </button>
            <button type="button" onClick={() => setDraft(null)} className="btn sm ghost">
              Отмена
            </button>
          </span>
        )}
        {error && <div className="small neg" style={{ whiteSpace: "normal" }}>{error}</div>}
      </td>
      <CostCells product={product} onSaved={() => onSaved(current ? Number(current.price) : 0)} />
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
