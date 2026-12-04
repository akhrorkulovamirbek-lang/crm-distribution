"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ProductKind, type ProductRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { cellStyle, formRowStyle, inputStyle, labelStyle, primaryButtonStyle, secondaryButtonStyle } from "@/lib/ui-styles";

export default function ProductsPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const canEditPrice = can("products.price.edit");
  const router = useRouter();

  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newSku, setNewSku] = useState("");
  const [newName, setNewName] = useState("");
  const [newUnit, setNewUnit] = useState("тонна");
  const [newPrice, setNewPrice] = useState("");
  const [newKind, setNewKind] = useState<ProductKind>("FINISHED");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  function reload() {
    if (!accessToken) return;
    api
      .listProducts(accessToken, { search: search || undefined })
      .then(setProducts)
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }

  // `search` intentionally excluded — refetch only on submit, not per keystroke.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reload, [accessToken]);

  async function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    reload();
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setCreateError(null);
    setIsSubmitting(true);
    try {
      await api.createProduct(accessToken, {
        sku: newSku,
        name: newName,
        unit: newKind === "FINISHED" ? "тонна" : newUnit,
        kind: newKind,
        price: newPrice && newKind === "FINISHED" ? Number(newPrice) : undefined,
      });
      setNewSku("");
      setNewName("");
      setNewUnit("тонна");
      setNewPrice("");
      setShowCreateForm(false);
      reload();
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Не удалось создать товар");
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

  return (
    <main>
      <AppHeader
        title="Склад"
        hint="Товары и сырьё: артикулы, единицы, минимальный остаток. Нажмите на товар, чтобы открыть карточку."
        actions={
          <button onClick={() => setShowCreateForm((v) => !v)} className="btn dark">
            + Добавить товар
          </button>
        }
      />

      <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
        <form onSubmit={handleSearchSubmit} style={{ display: "flex", gap: 8 }}>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по названию или SKU"
            style={inputStyle}
          />
          <button type="submit" style={secondaryButtonStyle}>
            Найти
          </button>
        </form>
      </div>

      {showCreateForm && (
        <form onSubmit={handleCreate} style={formRowStyle}>
          <label style={labelStyle}>
            Вид
            <select value={newKind} onChange={(e) => setNewKind(e.target.value as ProductKind)} style={inputStyle}>
              <option value="FINISHED">Готовая продукция</option>
              <option value="RAW">Сырьё</option>
            </select>
          </label>
          <label style={labelStyle}>
            SKU
            <input value={newSku} onChange={(e) => setNewSku(e.target.value)} required style={inputStyle} />
          </label>
          <label style={labelStyle}>
            Название
            <input value={newName} onChange={(e) => setNewName(e.target.value)} required style={inputStyle} />
          </label>
          <label style={labelStyle}>
            Единица измерения
            <select
              value={newKind === "FINISHED" ? "тонна" : newUnit}
              onChange={(e) => setNewUnit(e.target.value)}
              disabled={newKind === "FINISHED"}
              style={inputStyle}
            >
              <option value="тонна">тонна</option>
              {newKind === "RAW" && <option value="штука">штука (только мешки)</option>}
            </select>
          </label>
          {canEditPrice && newKind === "FINISHED" && (
          <label style={labelStyle}>
            Цена (сум)
            <input
              type="number"
              min="0"
              step="0.01"
              value={newPrice}
              onChange={(e) => setNewPrice(e.target.value)}
              style={inputStyle}
            />
          </label>
          )}
          <button type="submit" disabled={isSubmitting} style={primaryButtonStyle}>
            {isSubmitting ? "Создание..." : "Создать"}
          </button>
          {createError && <p style={{ color: "var(--danger)", width: "100%" }}>{createError}</p>}
        </form>
      )}

      {listError && <p style={{ color: "var(--danger)" }}>{listError}</p>}

      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
            <th style={cellStyle}>SKU</th>
            <th style={cellStyle}>Название</th>
            <th style={cellStyle}>Вид</th>
            <th style={cellStyle}>Ед. изм.</th>
            <th style={cellStyle}>Цена</th>
            <th style={cellStyle}>Статус</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.id} style={{ borderBottom: "1px solid var(--border)" }}>
              <td style={cellStyle}>
                <Link href={`/products/${p.id}`}>{p.sku}</Link>
              </td>
              <td style={cellStyle}>{p.name}</td>
              <td style={cellStyle}>{p.kind === "RAW" ? "Сырьё" : "Готовая продукция"}</td>
              <td style={cellStyle}>{p.unit}</td>
              <td style={cellStyle}>{p.prices[0] ? Number(p.prices[0].price).toLocaleString("ru-RU") : "—"}</td>
              <td style={cellStyle}>{p.status === "ACTIVE" ? "Активен" : "Архив"}</td>
            </tr>
          ))}
          {products.length === 0 && (
            <tr>
              <td style={cellStyle} colSpan={6}>
                Товаров пока нет
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}

