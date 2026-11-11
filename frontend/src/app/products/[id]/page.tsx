"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import Link from "next/link";
import { api, ApiError, type MaterialSupplierRow, type ProductPriceRecord, type ProductRecord } from "@/lib/api-client";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";
import { AppHeader } from "@/components/app-header";
import { StoredImage, UploadButton } from "@/components/file-controls";
import { cellStyle, compactButtonStyle, formRowStyle, infoLineStyle, inputStyle, labelStyle, primaryButtonStyle, secondaryButtonStyle } from "@/lib/ui-styles";

export default function ProductDetailPage() {
  return (
    <Suspense
      fallback={
        <main style={{ padding: 32 }}>
          <p>Загрузка...</p>
        </main>
      }
    >
      <ProductDetailContent />
    </Suspense>
  );
}

function ProductDetailContent() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const params = useParams<{ id: string }>();

  const [product, setProduct] = useState<ProductRecord | null>(null);
  const [editingMinStock, setEditingMinStock] = useState(false);
  const [minStockInput, setMinStockInput] = useState("");
  const [minStockError, setMinStockError] = useState<string | null>(null);
  const [priceHistory, setPriceHistory] = useState<ProductPriceRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [materialSuppliers, setMaterialSuppliers] = useState<MaterialSupplierRow[] | null>(null);

  const [showPriceForm, setShowPriceForm] = useState(false);
  const [newPrice, setNewPrice] = useState("");
  const [priceError, setPriceError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .getProduct(accessToken, params.id)
      .then(setProduct)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, params.id]);

  const loadPriceHistory = useCallback(() => {
    if (!accessToken) return;
    api
      .getProductPrices(accessToken, params.id)
      .then(setPriceHistory)
      .catch(() => undefined);
  }, [accessToken, params.id]);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(load, [load]);
  useEffect(loadPriceHistory, [loadPriceHistory]);

  // for сырьё: who brings it
  const isRaw = product?.kind === "RAW";
  useEffect(() => {
    if (!accessToken || !isRaw || !can("suppliers.view")) return;
    api.listSuppliersByProduct(accessToken, params.id).then(setMaterialSuppliers).catch(() => undefined);
  }, [accessToken, isRaw, can, params.id]);

  async function handleAddPrice(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setPriceError(null);
    setIsSubmitting(true);
    try {
      await api.addProductPrice(accessToken, params.id, Number(newPrice));
      setNewPrice("");
      setShowPriceForm(false);
      load();
      loadPriceHistory();
    } catch (err) {
      setPriceError(err instanceof ApiError ? err.message : "Не удалось изменить цену");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSaveMinStock(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setMinStockError(null);
    try {
      // an empty field clears the minimum (the product falls back to the default threshold)
      setProduct(await api.updateProduct(accessToken, params.id, { minStock: minStockInput === "" ? null : Number(minStockInput) }));
      setEditingMinStock(false);
    } catch (err) {
      setMinStockError(err instanceof ApiError ? err.message : "Не удалось сохранить");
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
    <main style={{ padding: 32, maxWidth: 960, margin: "0 auto" }}>
      <AppHeader title="Товары" />

      {loadError && <p style={{ color: "var(--danger)" }}>{loadError}</p>}

      {product && (
        <>
          <section
            style={{
              marginBottom: 24,
              padding: 16,
              border: "1px solid var(--border-strong)",
              borderRadius: 8,
            }}
          >
            <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 12 }}>
              {product.photoUrl && <StoredImage url={product.photoUrl} alt={`Фото: ${product.name}`} />}
              {can("products.edit") && accessToken && (
                <UploadButton
                  label={product.photoUrl ? "Заменить фото" : "Добавить фото"}
                  accept=".jpg,.jpeg,.png,.webp"
                  onUpload={(file) => api.uploadProductPhoto(accessToken, product.id, file).then(setProduct)}
                />
              )}
            </div>
            <h2 style={{ fontSize: 18, marginBottom: 6 }}>{product.name}</h2>
            <p style={infoLineStyle}>SKU: {product.sku}</p>
            <p style={infoLineStyle}>Единица измерения: {product.unit}</p>
            <p style={infoLineStyle}>Статус: {product.status === "ACTIVE" ? "Активен" : "Архив"}</p>
            {product.category && <p style={infoLineStyle}>Категория: {product.category}</p>}
            {product.prices[0] && (
              <p style={infoLineStyle}>Текущая цена: {Number(product.prices[0].price).toLocaleString("ru-RU")}</p>
            )}

            {editingMinStock ? (
              <form onSubmit={handleSaveMinStock} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 14 }}>Минимальный остаток, {product.unit}:</span>
                <input
                  type="number"
                  min="0"
                  step="0.001"
                  value={minStockInput}
                  onChange={(e) => setMinStockInput(e.target.value)}
                  placeholder="не задан"
                  style={{ ...inputStyle, width: 120 }}
                />
                <button type="submit" style={primaryButtonStyle}>
                  Сохранить
                </button>
                <button type="button" onClick={() => setEditingMinStock(false)} style={secondaryButtonStyle}>
                  Отмена
                </button>
                {minStockError && <span style={{ color: "var(--danger)", fontSize: 13 }}>{minStockError}</span>}
              </form>
            ) : (
              <p style={{ ...infoLineStyle, marginTop: 8 }}>
                Минимальный остаток:{" "}
                {product.minStock !== null ? `${Number(product.minStock).toLocaleString("ru-RU")} ${product.unit}` : "не задан"}{" "}
                {can("products.edit") && (
                  <button
                    onClick={() => {
                      setMinStockInput(product.minStock ?? "");
                      setMinStockError(null);
                      setEditingMinStock(true);
                    }}
                    style={compactButtonStyle}
                  >
                    Изменить
                  </button>
                )}
              </p>
            )}
            <p style={{ fontSize: 12, opacity: 0.65, marginTop: 4 }}>
              Когда доступно меньше минимального остатка, товар появляется на Dashboard в блоке «Низкие остатки».
            </p>
          </section>

          {isRaw && materialSuppliers && (
            <section style={{ marginBottom: 32 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <h3 style={{ fontSize: 16 }}>Поставщики этого сырья</h3>
                <Link href="/suppliers" style={{ textDecoration: "underline", fontSize: 14 }}>
                  Все поставщики
                </Link>
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
                    <th style={cellStyle}>Поставщик</th>
                    <th style={{ ...cellStyle, textAlign: "right" }}>Привезли всего</th>
                    <th style={{ ...cellStyle, textAlign: "right" }}>На сумму</th>
                    <th style={{ ...cellStyle, textAlign: "right" }}>Средняя цена</th>
                    <th style={{ ...cellStyle, textAlign: "right" }}>Поставок</th>
                    <th style={cellStyle}>Последняя</th>
                  </tr>
                </thead>
                <tbody>
                  {materialSuppliers.map((r) => (
                    <tr key={r.supplierId} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={cellStyle}>{r.supplierName}</td>
                      <td style={{ ...cellStyle, textAlign: "right" }}>
                        {formatQuantity(r.quantity)} {product.unit}
                      </td>
                      <td style={{ ...cellStyle, textAlign: "right" }}>{formatMoney(r.amount)}</td>
                      <td style={{ ...cellStyle, textAlign: "right" }}>{r.averagePrice !== null ? `${formatMoney(r.averagePrice)} / ${product.unit}` : "—"}</td>
                      <td style={{ ...cellStyle, textAlign: "right" }}>{r.deliveries}</td>
                      <td style={cellStyle}>{r.lastDeliveryAt ? formatDateTime(r.lastDeliveryAt) : "—"}</td>
                    </tr>
                  ))}
                  {materialSuppliers.length === 0 && (
                    <tr>
                      <td style={cellStyle} colSpan={6}>
                        Приходов этого сырья от поставщиков ещё не было. Приход записывается на странице «Поставщики».
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>
          )}

          <section>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ fontSize: 16 }}>История цен</h3>
              {can("products.price.edit") && (
                <button onClick={() => setShowPriceForm((v) => !v)} style={primaryButtonStyle}>
                  + Изменить цену
                </button>
              )}
            </div>

            {showPriceForm && (
              <form onSubmit={handleAddPrice} style={formRowStyle}>
                <label style={labelStyle}>
                  Новая цена
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    required
                    style={inputStyle}
                  />
                </label>
                <button type="submit" disabled={isSubmitting} style={primaryButtonStyle}>
                  {isSubmitting ? "Сохранение..." : "Сохранить"}
                </button>
                {priceError && <p style={{ color: "var(--danger)", width: "100%" }}>{priceError}</p>}
              </form>
            )}

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
                  <th style={cellStyle}>Цена</th>
                  <th style={cellStyle}>Действует с</th>
                </tr>
              </thead>
              <tbody>
                {priceHistory.map((p) => (
                  <tr key={p.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={cellStyle}>{Number(p.price).toLocaleString("ru-RU")}</td>
                    <td style={cellStyle}>{new Date(p.effectiveFrom).toLocaleString("ru-RU")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </main>
  );
}
