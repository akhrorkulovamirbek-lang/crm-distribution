"use client";

import { unitShort } from "@/lib/format";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ProductRecord, type StockMovementRecord, type StockRecord, type WarehouseRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { cellStyle, formRowStyle, infoLineStyle, inputStyle, labelStyle, primaryButtonStyle } from "@/lib/ui-styles";

const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  INITIAL: "Начальный остаток",
  RECEIPT: "Поступление",
  ADJUSTMENT: "Корректировка",
  WRITE_OFF: "Списание",
  PRODUCTION_USE: "Расход на производство",
  SHIPMENT: "Отгрузка",
};

export default function WarehouseDetailPage() {
  return (
    <Suspense
      fallback={
        <main style={{ padding: 32 }}>
          <p>Загрузка...</p>
        </main>
      }
    >
      <WarehouseDetailContent />
    </Suspense>
  );
}

function WarehouseDetailContent() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();
  const params = useParams<{ id: string }>();

  const [warehouse, setWarehouse] = useState<WarehouseRecord | null>(null);
  const [stocks, setStocks] = useState<StockRecord[]>([]);
  const [movements, setMovements] = useState<StockMovementRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showAdjustForm, setShowAdjustForm] = useState(false);
  const [adjProductId, setAdjProductId] = useState("");
  const [adjType, setAdjType] = useState<"INITIAL" | "RECEIPT" | "ADJUSTMENT" | "WRITE_OFF">("RECEIPT");
  const [adjQuantity, setAdjQuantity] = useState("");
  const [adjError, setAdjError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadStocks = useCallback(() => {
    if (!accessToken) return;
    api
      .listStocks(accessToken, { warehouseId: params.id })
      .then(setStocks)
      .catch(() => undefined);
  }, [accessToken, params.id]);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken) return;
    api
      .listWarehouses(accessToken)
      .then((list) => {
        const found = list.find((w) => w.id === params.id);
        setWarehouse(found ?? null);
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, params.id]);

  const loadMovements = useCallback(() => {
    if (!accessToken) return;
    api
      .listStockMovements(accessToken, { warehouseId: params.id })
      .then(setMovements)
      .catch(() => undefined);
  }, [accessToken, params.id]);

  useEffect(loadStocks, [loadStocks]);
  useEffect(loadMovements, [loadMovements]);

  useEffect(() => {
    if (!accessToken) return;
    api.listProducts(accessToken).then(setProducts).catch(() => undefined);
  }, [accessToken]);

  async function handleAdjust(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setAdjError(null);
    setIsSubmitting(true);
    try {
      const signedQuantity = adjType === "WRITE_OFF" ? -Math.abs(Number(adjQuantity)) : Math.abs(Number(adjQuantity));
      await api.adjustStock(accessToken, {
        warehouseId: params.id,
        productId: adjProductId,
        type: adjType,
        quantity: signedQuantity,
      });
      setAdjQuantity("");
      setShowAdjustForm(false);
      loadStocks();
      loadMovements();
    } catch (err) {
      setAdjError(err instanceof ApiError ? err.message : "Не удалось изменить остаток");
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
    <main style={{ padding: 32, maxWidth: 960, margin: "0 auto" }}>
      <AppHeader title="Склады" />

      {loadError && <p style={{ color: "var(--danger)" }}>{loadError}</p>}

      {warehouse && (
        <>
          <section
            style={{ marginBottom: 24, padding: 16, border: "1px solid var(--border-strong)", borderRadius: 8 }}
          >
            <h2 style={{ fontSize: 18, marginBottom: 6 }}>{warehouse.name}</h2>
            {warehouse.region && <p style={infoLineStyle}>Регион: {warehouse.region.name}</p>}
            {warehouse.address && <p style={infoLineStyle}>Адрес: {warehouse.address}</p>}
          </section>

          <section>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ fontSize: 16 }}>Остатки</h3>
              <button onClick={() => setShowAdjustForm((v) => !v)} style={primaryButtonStyle}>
                + Изменить остаток
              </button>
            </div>

            {showAdjustForm && (
              <form onSubmit={handleAdjust} style={formRowStyle}>
                <label style={labelStyle}>
                  Товар
                  <select value={adjProductId} onChange={(e) => setAdjProductId(e.target.value)} required style={inputStyle}>
                    <option value="" disabled>
                      Выберите товар
                    </option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </label>
                <label style={labelStyle}>
                  Тип движения
                  <select value={adjType} onChange={(e) => setAdjType(e.target.value as typeof adjType)} style={inputStyle}>
                    <option value="INITIAL">Начальный остаток</option>
                    <option value="RECEIPT">Поступление</option>
                    <option value="ADJUSTMENT">Корректировка</option>
                    <option value="WRITE_OFF">Списание</option>
                  </select>
                </label>
                <label style={labelStyle}>
                  Количество
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={adjQuantity}
                    onChange={(e) => setAdjQuantity(e.target.value)}
                    required
                    style={inputStyle}
                  />
                </label>
                <button type="submit" disabled={isSubmitting} style={primaryButtonStyle}>
                  {isSubmitting ? "Сохранение..." : "Сохранить"}
                </button>
                {adjError && <p style={{ color: "var(--danger)", width: "100%" }}>{adjError}</p>}
              </form>
            )}

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
                  <th style={cellStyle}>Товар</th>
                  <th style={cellStyle}>Фактически</th>
                  <th style={cellStyle}>Резерв</th>
                  <th style={cellStyle}>Доступно</th>
                </tr>
              </thead>
              <tbody>
                {stocks.map((s) => (
                  <tr key={s.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={cellStyle}>
                      {s.product.name} ({unitShort(s.product.unit)})
                    </td>
                    <td style={cellStyle}>{s.quantityOnHand}</td>
                    <td style={cellStyle}>{s.quantityReserved}</td>
                    <td style={cellStyle}>{s.quantityAvailable}</td>
                  </tr>
                ))}
                {stocks.length === 0 && (
                  <tr>
                    <td style={cellStyle} colSpan={4}>
                      Остатков пока нет
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>

          <section style={{ marginTop: 32 }}>
            <h3 style={{ fontSize: 16, marginBottom: 12 }}>История движений</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
                  <th style={cellStyle}>Товар</th>
                  <th style={cellStyle}>Тип</th>
                  <th style={cellStyle}>Количество</th>
                  <th style={cellStyle}>Дата</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={cellStyle}>{m.product.name}</td>
                    <td style={cellStyle}>{MOVEMENT_TYPE_LABELS[m.type] ?? m.type}</td>
                    <td style={cellStyle}>{Number(m.quantity) > 0 ? `+${m.quantity}` : m.quantity}</td>
                    <td style={cellStyle}>{new Date(m.createdAt).toLocaleString("ru-RU")}</td>
                  </tr>
                ))}
                {movements.length === 0 && (
                  <tr>
                    <td style={cellStyle} colSpan={4}>
                      Движений пока нет
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        </>
      )}
    </main>
  );
}
