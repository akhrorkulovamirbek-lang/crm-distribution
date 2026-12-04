"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ProductKind, type RawForecastRow, type ProductRecord, type StockRecord, type SupplierRecord, type WarehouseRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { ExportButton } from "@/components/export-button";
import { StatusBadge } from "@/components/status-badge";
import { formatQuantity, plural, unitShort } from "@/lib/format";
import { RawForecastTable } from "@/components/raw-forecast";

/** Same fallback the dashboard uses for products with no "минимальный остаток" of their own. */
const LOW_STOCK_FALLBACK = 10;

const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

type Form = "receipt" | "writeoff" | "warehouse" | null;

export default function WarehousesPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();

  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [stocks, setStocks] = useState<StockRecord[] | null>(null);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [forecast, setForecast] = useState<RawForecastRow[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const [tab, setTab] = useState<ProductKind>("FINISHED");
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [receiptSupplierId, setReceiptSupplierId] = useState("");
  const [receiptAmount, setReceiptAmount] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [query, setQuery] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);

  const [form, setForm] = useState<Form>(null);
  const [receiptWarehouseId, setReceiptWarehouseId] = useState("");
  const [receiptProductId, setReceiptProductId] = useState("");
  const [receiptQuantity, setReceiptQuantity] = useState("");
  const [receiptComment, setReceiptComment] = useState("");
  const [newName, setNewName] = useState("");
  const [newAddress, setNewAddress] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listWarehouses(accessToken)
      .then(setWarehouses)
      .catch((err) => setListError(errorText(err, "Ошибка загрузки")));
    api
      .listStocks(accessToken)
      .then(setStocks)
      .catch((err) => setListError(errorText(err, "Ошибка загрузки")));
    api.getRawForecast(accessToken).then(setForecast).catch(() => undefined);
  }, [accessToken]);

  useEffect(load, [load]);

  // products only feed the forms' pickers; suppliers — the сырьё receipt (optional)
  useEffect(() => {
    if (!accessToken) return;
    api.listProducts(accessToken, { status: "ACTIVE" }).then(setProducts).catch(() => undefined);
  }, [accessToken]);

  const canBuy = can("suppliers.edit");
  useEffect(() => {
    if (!accessToken || !canBuy) return;
    api.listSuppliers(accessToken).then(setSuppliers).catch(() => undefined);
  }, [accessToken, canBuy]);

  function openForm(next: Form) {
    setForm((current) => (current === next ? null : next));
    setFormError(null);
    setSavedNote(null);
    // one warehouse = nothing to choose
    if (next !== "warehouse" && !receiptWarehouseId) setReceiptWarehouseId(warehouseFilter || (warehouses.length === 1 ? warehouses[0].id : ""));
  }

  async function handleReceipt(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setFormError(null);
    setIsSubmitting(true);
    try {
      const product = products.find((p) => p.id === receiptProductId);
      if (form === "receipt" && receiptSupplierId) {
        // сырьё from a supplier: one step puts it in stock and records what we owe them
        await api.recordPurchase(accessToken, receiptSupplierId, {
          amount: Number(receiptAmount),
          productId: receiptProductId,
          warehouseId: receiptWarehouseId,
          quantity: Number(receiptQuantity),
          comment: receiptComment.trim() || undefined,
        });
        const supplier = suppliers.find((x) => x.id === receiptSupplierId);
        setSavedNote(`Принято: ${product?.name}, ${formatQuantity(Number(receiptQuantity))} ${unitShort(product?.unit)}. Долг поставщику «${supplier?.name}» вырос на ${Number(receiptAmount).toLocaleString("ru-RU")}.`);
      } else {
        const writeOff = form === "writeoff";
        const saved = await api.adjustStock(accessToken, {
          warehouseId: receiptWarehouseId,
          productId: receiptProductId,
          type: writeOff ? "PRODUCTION_USE" : "RECEIPT",
          quantity: writeOff ? -Number(receiptQuantity) : Number(receiptQuantity),
          comment: writeOff ? `В производство${receiptComment.trim() ? `: ${receiptComment.trim()}` : ""}` : receiptComment.trim() || undefined,
        });
        setSavedNote(
          `${writeOff ? "Списано в производство" : "Принято"}: ${saved.product.name}, ${formatQuantity(Number(receiptQuantity))} ${unitShort(saved.product.unit)}. Теперь на складе ${formatQuantity(Number(saved.quantityOnHand))}.`,
        );
      }
      setReceiptAmount("");
      setReceiptProductId("");
      setReceiptQuantity("");
      setReceiptComment("");
      load();
    } catch (err) {
      setFormError(errorText(err, "Не удалось провести поступление"));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateWarehouse(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setFormError(null);
    setIsSubmitting(true);
    try {
      await api.createWarehouse(accessToken, { name: newName, address: newAddress || undefined });
      setNewName("");
      setNewAddress("");
      setForm(null);
      load();
    } catch (err) {
      setFormError(errorText(err, "Не удалось создать склад"));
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

  const canEdit = can("warehouse.stock.edit");
  const isRaw = tab === "RAW";
  const kindOf = (s: StockRecord) => s.product.kind ?? "FINISHED";
  const counts = { FINISHED: (stocks ?? []).filter((s) => kindOf(s) === "FINISHED").length, RAW: (stocks ?? []).filter((s) => kindOf(s) === "RAW").length };
  const tabProducts = products.filter((p) => (p.kind ?? "FINISHED") === tab);
  const needle = query.trim().toLowerCase();
  const rows = (stocks ?? [])
    .map((s) => {
      // сырьё is never reserved by orders: all of it is there to use
      const available = Number(s.quantityAvailable);
      const minimum = s.product.minStock != null ? Number(s.product.minStock) : LOW_STOCK_FALLBACK;
      return { stock: s, available, isLow: available < minimum, isOut: available <= 0 };
    })
    .filter((row) => kindOf(row.stock) === tab)
    .filter((row) => !warehouseFilter || row.stock.warehouseId === warehouseFilter)
    .filter((row) => !needle || row.stock.product.name.toLowerCase().includes(needle) || row.stock.product.sku.toLowerCase().includes(needle))
    .filter((row) => !onlyLow || row.isLow)
    .sort((a, b) => a.stock.product.name.localeCompare(b.stock.product.name, "ru") || a.stock.warehouse.name.localeCompare(b.stock.warehouse.name, "ru"));

  return (
    <main>
      <AppHeader
        title="Склад"
        actions={
          canEdit && (
            <>
              {isRaw && can("warehouse.import") && (
                <Link href="/import-export?type=production_use" className="btn">
                  Отчёт смены из Excel
                </Link>
              )}
              {isRaw && (
                <button type="button" className="btn" onClick={() => openForm("writeoff")}>
                  Списать в производство
                </button>
              )}
              <button type="button" className="btn dark" onClick={() => openForm("receipt")}>
                <Plus size={18} strokeWidth={2.2} aria-hidden />
                {isRaw ? "Поступление сырья" : "Поступление"}
              </button>
            </>
          )
        }
        subtitle={stocks ? `${plural(warehouses.length, ["склад", "склада", "складов"])}` : undefined}
        hint={
          isRaw
            ? "Сырьё: клинкер, гипс, добавки, мешки. «Поступление сырья» — пришло на склад (если указать поставщика и сумму, вырастет наш долг ему). «Списать в производство» — израсходовано на выпуск цемента."
            : "Готовая продукция по складам. «Можно продать» — всё, что на складе, минус уже обещанное по заказам (резерв)."
        }
      />

      <div className="toolbar" role="tablist" aria-label="Что показать">
        {(["FINISHED", "RAW"] as ProductKind[]).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className="chip"
            onClick={() => {
              setTab(k);
              setForm(null);
              setReceiptProductId("");
              setSavedNote(null);
            }}
          >
            {k === "FINISHED" ? "Готовая продукция" : "Сырьё"} <span className="n">{counts[k]}</span>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <input
          className="input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={isRaw ? "Сырьё или артикул" : "Товар или артикул"}
          aria-label="Найти товар в остатках"
          style={{ width: 240, borderRadius: "var(--pill)" }}
        />
        {warehouses.length > 1 && (
          <select className="select" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)} aria-label="Склад">
            <option value="">Склад: все</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="chip" aria-pressed={onlyLow} onClick={() => setOnlyLow((v) => !v)}>
          Заканчиваются
        </button>
        <span className="app-spacer" />
        <ExportButton type="stocks" filters={{ warehouseId: warehouseFilter || undefined }} requires={["warehouse.export", "warehouse.view"]} />
        {canEdit && (
          <button type="button" className="btn" onClick={() => openForm("warehouse")}>
            Добавить склад
          </button>
        )}
      </div>

      {(form === "receipt" || form === "writeoff") && (
        <form onSubmit={handleReceipt} className="card" style={{ display: "flex", gap: 14, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 18 }}>
          <label className="field" style={{ flex: "0 1 220px" }}>
            <span className="lbl">Склад</span>
            <select className="input" value={receiptWarehouseId} onChange={(e) => setReceiptWarehouseId(e.target.value)} required>
              <option value="" disabled>
                Выберите склад
              </option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ flex: "1 1 260px" }}>
            <span className="lbl">{isRaw ? "Сырьё" : "Товар"}</span>
            <select className="input" value={receiptProductId} onChange={(e) => setReceiptProductId(e.target.value)} required>
              <option value="" disabled>
                {isRaw ? "Выберите сырьё" : "Выберите товар"}
              </option>
              {tabProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku}), {unitShort(p.unit)}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ flex: "0 1 150px" }}>
            <span className="lbl">{form === "writeoff" ? "Сколько израсходовано" : "Сколько пришло"}</span>
            <input className="input" type="number" min="0.001" step="0.001" value={receiptQuantity} onChange={(e) => setReceiptQuantity(e.target.value)} required />
          </label>
          {isRaw && form === "receipt" && canBuy && (
            <>
              <label className="field" style={{ flex: "0 1 220px" }}>
                <span className="lbl">Поставщик (необязательно)</span>
                <select className="input" value={receiptSupplierId} onChange={(e) => setReceiptSupplierId(e.target.value)}>
                  <option value="">—</option>
                  {suppliers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              {receiptSupplierId && (
                <label className="field" style={{ flex: "0 1 160px" }}>
                  <span className="lbl">Сумма поставщику</span>
                  <input className="input" type="number" min="0.01" step="0.01" value={receiptAmount} onChange={(e) => setReceiptAmount(e.target.value)} required />
                </label>
              )}
            </>
          )}
          <label className="field" style={{ flex: "1 1 200px" }}>
            <span className="lbl">Комментарий (необязательно)</span>
            <input className="input" value={receiptComment} onChange={(e) => setReceiptComment(e.target.value)} placeholder="Накладная №…" />
          </label>
          <button type="submit" className="btn pri" disabled={isSubmitting}>
            {isSubmitting ? "Сохраняем..." : form === "writeoff" ? "Списать" : "Принять на склад"}
          </button>
          {warehouses.length === 0 && <p className="small neg" style={{ width: "100%" }}>Сначала добавьте склад.</p>}
          {warehouses.length > 0 && tabProducts.length === 0 && (
            <p className="small neg" style={{ width: "100%" }}>
              {isRaw ? "Сначала заведите сырьё во вкладке " : "Сначала заведите товар во вкладке "}
              <Link href="/products">«Товары»</Link>
              {isRaw ? " (вид — «Сырьё»)." : "."}
            </p>
          )}
          {formError && <p className="small neg" style={{ width: "100%" }}>{formError}</p>}
          {savedNote && <p className="small" style={{ width: "100%", color: "var(--success)" }}>{savedNote}</p>}
        </form>
      )}

      {form === "warehouse" && (
        <form onSubmit={handleCreateWarehouse} className="card" style={{ display: "flex", gap: 14, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 18 }}>
          <label className="field" style={{ flex: "1 1 240px" }}>
            <span className="lbl">Название склада</span>
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} required />
          </label>
          <label className="field" style={{ flex: "1 1 240px" }}>
            <span className="lbl">Адрес (необязательно)</span>
            <input className="input" value={newAddress} onChange={(e) => setNewAddress(e.target.value)} />
          </label>
          <button type="submit" className="btn pri" disabled={isSubmitting}>
            {isSubmitting ? "Создаём..." : "Создать склад"}
          </button>
          {formError && <p className="small neg" style={{ width: "100%" }}>{formError}</p>}
        </form>
      )}

      {listError && <p className="neg">{listError}</p>}

      {isRaw && forecast && (
        <section style={{ marginBottom: 24 }}>
          <h3 style={{ fontSize: 16, marginBottom: 4 }}>Прогноз для закупа</h3>
          <p className="small" style={{ marginBottom: 10 }}>
            Расход в день — среднее за весь период с первого списания в производство (отчёты смены и «Списать в производство»).
            Остаток — по всем складам. «Заказать до» = дата окончания минус срок поставки (задаётся в карточке сырья).
          </p>
          <RawForecastTable rows={forecast} />
        </section>
      )}

      {isRaw && forecast && <h3 style={{ fontSize: 16, marginBottom: 10 }}>Остатки по складам</h3>}

      <table className="tight">
        <thead>
          <tr>
            <th>{isRaw ? "Сырьё" : "Товар"}</th>
            <th>Склад</th>
            <th className="num">На складе</th>
            {!isRaw && <th className="num">В резерве</th>}
            {!isRaw && <th className="num">Можно продать</th>}
            <th>Состояние</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ stock, available, isLow, isOut }) => (
            <tr key={stock.id}>
              <td>
                <Link href={`/products/${stock.productId}`} className="row-link" style={{ fontWeight: 600 }}>
                  {stock.product.name}
                </Link>
                <div className="small">{stock.product.sku}</div>
              </td>
              <td>
                <Link href={`/warehouses/${stock.warehouseId}`}>{stock.warehouse.name}</Link>
              </td>
              {isRaw ? (
                <td className="num" style={{ fontWeight: 700 }}>
                  {formatQuantity(Number(stock.quantityOnHand))} <span className="small" style={{ fontWeight: 400 }}>{unitShort(stock.product.unit)}</span>
                </td>
              ) : (
                <>
                  <td className="num">{formatQuantity(Number(stock.quantityOnHand))}</td>
                  <td className="num">{Number(stock.quantityReserved) > 0 ? formatQuantity(Number(stock.quantityReserved)) : "—"}</td>
                  <td className="num" style={{ fontWeight: 700 }}>
                    {formatQuantity(available)} <span className="small" style={{ fontWeight: 400 }}>{unitShort(stock.product.unit)}</span>
                  </td>
                </>
              )}
              <td>
                {isOut ? (
                  <StatusBadge tone="danger">Нет в наличии</StatusBadge>
                ) : isLow ? (
                  <StatusBadge tone="warning">Заканчивается</StatusBadge>
                ) : (
                  <StatusBadge tone="success">В наличии</StatusBadge>
                )}
              </td>
            </tr>
          ))}
          {stocks && rows.length === 0 && (
            <tr>
              <td colSpan={isRaw ? 4 : 6} className="small">
                {counts[tab] === 0
                  ? isRaw
                    ? "Сырья на складах пока нет — заведите его в «Товарах» (вид «Сырьё») и нажмите «Поступление сырья»."
                    : "Остатков пока нет — нажмите «Поступление», чтобы принять первый товар."
                  : "Под выбранные условия ничего не подходит."}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {warehouses.length > 0 && (
        <p className="small" style={{ marginTop: 14 }}>
          Склады:{" "}
          {warehouses.map((w, index) => (
            <span key={w.id}>
              {index > 0 && " · "}
              <Link href={`/warehouses/${w.id}`}>{w.name}</Link>
            </span>
          ))}{" "}
          — в карточке склада история движений, корректировки и списания.
        </p>
      )}
    </main>
  );
}
