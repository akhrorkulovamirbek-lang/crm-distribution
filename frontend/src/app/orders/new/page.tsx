"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  api,
  ApiError,
  type ClientRecord,
  type CreditPreview,
  type OutletRecord,
  type ProductRecord,
  type StockRecord,
  type WarehouseRecord,
  PACKAGING_LABELS,
  type OrderRecord,
  type OrderPackaging,
} from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { StatusBadge } from "@/components/status-badge";
import { formatMoney, formatQuantity, unitShort } from "@/lib/format";
import { byGrade, gradeOf, isBagProduct } from "@/lib/grades";

interface DraftItem {
  productId: string;
  quantity: string;
  /** The price agreed with this client; "" — the price list. */
  price: string;
}

/** Wait this long after the last change before recalculating the limit. */
const PREVIEW_DEBOUNCE_MS = 300;

const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

export default function NewOrderPage() {
  return (
    <Suspense fallback={<p style={{ padding: 32 }}>Загрузка...</p>}>
      <NewOrderForm />
    </Suspense>
  );
}

function NewOrderForm() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();
  // "Новый заказ" from a client's card or list row comes with the client already chosen
  const params = useSearchParams();
  const presetClientId = params.get("clientId") ?? "";
  // "Повторить заказ": the same client, legal entity, warehouse, goods, truck and packaging
  const repeatId = params.get("repeat") ?? "";
  const [repeatOf, setRepeatOf] = useState<OrderRecord | null>(null);

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);

  const [clientId, setClientId] = useState(presetClientId);
  const [client, setClient] = useState<ClientRecord | null>(null);
  const [outlets, setOutlets] = useState<OutletRecord[]>([]);
  const [legalEntityId, setLegalEntityId] = useState("");
  const [outletId, setOutletId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [stocks, setStocks] = useState<{
    warehouseId: string;
    rows: StockRecord[];
  } | null>(null);
  const [items, setItems] = useState<DraftItem[]>([{ productId: "", quantity: "", price: "" }]);
  const [comment, setComment] = useState("");
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [packaging, setPackaging] = useState<OrderPackaging | "">("");
  const [clientQuery, setClientQuery] = useState<string | null>(null);
  const [knownVehicles, setKnownVehicles] = useState<{
    clientId: string;
    numbers: string[];
  } | null>(null);

  // kept with the request it answers, so a late reply can't show figures for an older draft
  const [preview, setPreview] = useState<{
    key: string;
    data: CreditPreview;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedDraft, setSavedDraft] = useState<{
    id: string;
    orderNumber: string;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken || !repeatId) return;
    api
      .getOrder(accessToken, repeatId)
      .then((o) => {
        setRepeatOf(o);
        setClientId(o.clientId);
        setWarehouseId(o.warehouseId);
        setItems(o.items.map((i) => ({ productId: i.productId, quantity: String(Number(i.quantity)), price: "" })));
        setVehicleNumber(o.vehicleNumber ?? "");
        setPackaging(o.packaging ?? "");
      })
      .catch(() => undefined);
  }, [accessToken, repeatId]);

  useEffect(() => {
    if (!accessToken) return;
    // a dealer's own customers buy through the dealer — the order goes on the dealer
    api
      .listClients(accessToken, { status: "ACTIVE" })
      .then((list) => setClients(list.filter((c) => !c.dealerId).sort((a, b) => a.name.localeCompare(b.name, "ru"))))
      .catch(() => undefined);
    api
      .listWarehouses(accessToken)
      .then(setWarehouses)
      .catch(() => undefined);
    api
      .listProducts(accessToken, { status: "ACTIVE", kind: "FINISHED" })
      .then(setProducts)
      .catch(() => undefined);
  }, [accessToken]);

  // the chosen client's own prices (dealers each get theirs) — the default for every line
  const [clientPrices, setClientPrices] = useState<{
    clientId: string;
    byProduct: Map<string, number>;
  } | null>(null);
  useEffect(() => {
    if (!accessToken || !clientId) return;
    api
      .getClientPrices(accessToken, clientId)
      .then((rows) =>
        setClientPrices({
          clientId,
          byProduct: new Map(rows.filter((r) => r.clientPrice !== null).map((r) => [r.productId, r.clientPrice!])),
        }),
      )
      .catch(() => undefined);
  }, [accessToken, clientId]);

  // the chosen client's legal entities and outlets
  useEffect(() => {
    if (!accessToken || !clientId) return;
    let cancelled = false;
    api
      .getClient(accessToken, clientId)
      .then((loaded) => {
        if (cancelled) return;
        setClient(loaded);
        // one legal entity = nothing to choose
        const repeatedEntity = repeatOf?.clientId === loaded.id ? repeatOf.legalEntityId : null;
        setLegalEntityId(repeatedEntity ?? (loaded.legalEntities?.length === 1 ? loaded.legalEntities[0].id : ""));
      })
      .catch(() => undefined);
    api
      .listOutlets(accessToken, { clientId })
      .then((list) => !cancelled && setOutlets(list))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [accessToken, clientId, repeatOf]);

  // what is on the chosen warehouse (needs the warehouse permission; without it the column is empty)
  useEffect(() => {
    if (!accessToken || !warehouseId) return;
    let cancelled = false;
    api
      .listStocks(accessToken, { warehouseId })
      .then((rows) => !cancelled && setStocks({ warehouseId, rows }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [accessToken, warehouseId]);

  // Trucks this client sent before — offered as suggestions under the "Машина" field.
  useEffect(() => {
    if (!accessToken || !clientId) return;
    api
      .listClientVehicles(accessToken, clientId)
      .then((numbers) => setKnownVehicles({ clientId, numbers }))
      .catch(() => undefined);
  }, [accessToken, clientId]);

  const filledItems = items
    .filter((item) => item.productId && Number(item.quantity) > 0)
    .map((item) => ({
      productId: item.productId,
      quantity: Number(item.quantity),
      ...(Number(item.price) > 0 ? { price: Number(item.price) } : {}),
    }));
  const previewKey = legalEntityId ? `${legalEntityId}|${JSON.stringify(filledItems)}` : "";

  useEffect(() => {
    if (!accessToken || !previewKey) return;
    const [previewLegalEntityId, itemsJson] = [previewKey.slice(0, previewKey.indexOf("|")), previewKey.slice(previewKey.indexOf("|") + 1)];
    const timer = setTimeout(() => {
      api
        .previewCredit(accessToken, {
          legalEntityId: previewLegalEntityId,
          items: JSON.parse(itemsJson),
        })
        .then((data) => setPreview({ key: previewKey, data }))
        .catch(() => undefined);
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [accessToken, previewKey]);

  function changeClient(nextClientId: string) {
    setClientId(nextClientId);
    setClient(null);
    setOutlets([]);
    setLegalEntityId("");
    setOutletId("");
  }

  function updateItem(index: number, patch: Partial<DraftItem>) {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const legalEntities = client?.id === clientId ? (client.legalEntities ?? []) : [];
  const productById = new Map(products.map((p) => [p.id, p]));
  const availableByProduct = stocks?.warehouseId === warehouseId ? new Map(stocks.rows.map((s) => [s.productId, Number(s.quantityAvailable)])) : null;

  // a bag product («… 50 кг», «в мешках») is loaded in bags, a «навал» product in bulk — the order can't say otherwise
  // every grade is two products — россыпью and в мешках — so the product says how it is loaded
  const packagingOf = (name: string): OrderPackaging => (isBagProduct(name) ? "BAG" : "BULK");
  /** Same grade in the other packaging, if the plant sells it that way. */
  const twinOf = (productId: string, to: OrderPackaging) => {
    const p = productById.get(productId);
    if (!p || packagingOf(p.name) === to) return productId;
    return products.find((x) => x.id !== p.id && gradeOf(x.name) === gradeOf(p.name) && packagingOf(x.name) === to)?.id ?? productId;
  };
  function choosePackaging(value: OrderPackaging) {
    setPackaging(value);
    // switch the lines to that packaging — its own product, stock and price
    setItems((prev) => prev.map((i) => (i.productId && twinOf(i.productId, value) !== i.productId ? { ...i, productId: twinOf(i.productId, value), price: "" } : i)));
  }
  const chosenPackagings = new Set(items.map((i) => productById.get(i.productId)).filter((p) => !!p).map((p) => packagingOf(p!.name)));
  const forcedPackaging: OrderPackaging | null = chosenPackagings.size === 1 ? ([...chosenPackagings][0] ?? null) : null;
  const effectivePackaging: OrderPackaging | "" = forcedPackaging ?? packaging;
  const clientText = clientQuery ?? clients.find((c) => c.id === clientId)?.name ?? "";

  const rows = items.map((item) => {
    const product = productById.get(item.productId);
    const quantity = Number(item.quantity) || 0;
    const priceList = product?.prices[0] ? Number(product.prices[0].price) : null;
    const ownPrice = product && clientPrices?.clientId === clientId ? (clientPrices.byProduct.get(product.id) ?? null) : null;
    // what the line costs unless the manager types another price: the client's own, else the price list
    const listPrice = ownPrice ?? priceList;
    const price = Number(item.price) > 0 ? Number(item.price) : listPrice;
    const available = product && availableByProduct ? (availableByProduct.get(product.id) ?? 0) : null;
    return {
      item,
      product,
      quantity,
      price,
      listPrice,
      priceList,
      ownPrice,
      available,
      sum: price !== null ? price * quantity : null,
      short: available !== null && quantity > available,
    };
  });
  const anyShort = rows.some((row) => row.short);
  const orderTotal = rows.reduce((sum, row) => sum + (row.sum ?? 0), 0);

  const current = preview?.key === previewKey ? preview.data : null;
  const finance = current?.finance ?? null;
  const step1Done = Boolean(clientId && legalEntityId);
  const step2Done = step1Done && Boolean(warehouseId) && filledItems.length > 0 && !anyShort;
  const canSubmit = step2Done && !isSubmitting && !savedDraft;

  async function submit(confirm: boolean) {
    if (!accessToken || !step2Done) return;
    setError(null);
    setIsSubmitting(true);
    let created: { id: string; orderNumber: string } | null = null;
    try {
      created = await api.createOrder(accessToken, {
        clientId,
        legalEntityId,
        warehouseId,
        outletId: outletId || undefined,
        comment: comment.trim() || undefined,
        vehicleNumber: vehicleNumber.trim() || undefined,
        packaging: effectivePackaging || undefined,
        items: filledItems,
      });
      // confirming is what reserves the goods — or, over the limit, sends the order for approval
      if (confirm) await api.confirmOrder(accessToken, created.id);
      router.push(`/orders/${created.id}`);
    } catch (err) {
      if (created) {
        // the order exists; only the second step failed — say so instead of losing it
        setSavedDraft(created);
        setError(`Заказ ${created.orderNumber} сохранён как черновик, но подтвердить его не удалось: ${errorText(err, "ошибка")}`);
      } else {
        setError(errorText(err, "Не удалось создать заказ"));
      }
      setIsSubmitting(false);
    }
  }

  return (
    <main>
      <AppHeader
        title="Новый заказ"
        back={{ href: "/orders", label: "К заказам" }}
        subtitle={`Менеджер ${user.fullName}`}
        hint="Заполните три шага сверху вниз. Справа система сама считает сумму и хватает ли клиенту лимита — если нет, заказ уйдёт на согласование."
      />

      <div className="split">
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <section className="card">
            <SectionHead n={1} done={step1Done} title="Клиент" />
            <div className="grid3">
              <label className="field">
                <span className="lbl">Клиент</span>
                <input
                  className="input"
                  list="order-clients"
                  placeholder="Начните печатать название"
                  value={clientText}
                  onChange={(e) => {
                    const text = e.target.value;
                    setClientQuery(text);
                    const found = clients.find((c) => c.name.trim().toLowerCase() === text.trim().toLowerCase());
                    if (found && found.id !== clientId) changeClient(found.id);
                    if (!found && clientId) changeClient("");
                  }}
                />
                <datalist id="order-clients">
                  {clients.map((c) => (
                    <option key={c.id} value={c.name} />
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span className="lbl">Юридическое лицо</span>
                <select className="input" value={legalEntityId} onChange={(e) => setLegalEntityId(e.target.value)} disabled={!clientId}>
                  <option value="" disabled>
                    {clientId && client && legalEntities.length === 0 ? "У клиента нет юрлиц" : "Выберите юрлицо"}
                  </option>
                  {legalEntities.map((le) => (
                    <option key={le.id} value={le.id}>
                      {le.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="lbl">Торговая точка (необязательно)</span>
                <select className="input" value={outletId} onChange={(e) => setOutletId(e.target.value)} disabled={outlets.length === 0}>
                  <option value="">{outlets.length === 0 ? "Точек нет" : "Не выбрана"}</option>
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {!clientId && (
              <p className="small" style={{ marginTop: 10 }}>
                {clientText ? "Такого клиента нет — выберите из подсказок. " : ""}Клиенты дилера заказывают через дилера — выберите дилера.
              </p>
            )}
            {clientId && client && legalEntities.length === 0 && (
              <p className="small neg" style={{ marginTop: 12 }}>
                Заказ оформляется на юрлицо. Сначала добавьте его в <Link href={`/clients/${clientId}`}>карточке клиента</Link>.
              </p>
            )}
            {clientId && (
              <p className="small" style={{ marginTop: 12 }}>
                <Link href={`/clients/${clientId}`}>Карточка клиента →</Link>
              </p>
            )}
          </section>

          <section className="card">
            <SectionHead n={2} done={step2Done} title="Что отгружаем" />
            <div style={{ maxWidth: 360, marginBottom: 16 }}>
              <label className="field">
                <span className="lbl">Склад отгрузки</span>
                <select className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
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
            </div>

            <div style={{ overflowX: "auto" }}>
              <table className="tight">
                <thead>
                  <tr>
                    <th>Товар</th>
                    <th>На складе</th>
                    <th className="num">Количество</th>
                    <th className="num">Цена</th>
                    <th className="num">Сумма</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={index}>
                      <td style={{ minWidth: 190 }}>
                        <select
                          className="input"
                          value={row.item.productId}
                          onChange={(e) =>
                            updateItem(index, {
                              productId: e.target.value,
                              price: "",
                            })
                          }
                          aria-label={`Товар, строка ${index + 1}`}
                        >
                          <option value="" disabled>
                            Выберите товар
                          </option>
                          {byGrade(products).flatMap((g) => g.items.map((x) => x.product)).map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.sku})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {row.product && row.available !== null ? (
                          <span className={row.short || row.available === 0 ? "stock-low" : "stock-ok"}>
                            {formatQuantity(row.available)} {unitShort(row.product.unit)}
                          </span>
                        ) : (
                          <span className="small">{warehouseId ? "—" : "выберите склад"}</span>
                        )}
                      </td>
                      <td className="num">
                        <input
                          className="input"
                          type="number"
                          min="0"
                          step="0.001"
                          value={row.item.quantity}
                          onChange={(e) => updateItem(index, { quantity: e.target.value })}
                          aria-label={`Количество, строка ${index + 1}`}
                          style={{ width: 104, textAlign: "right" }}
                        />
                      </td>
                      <td className="num">
                        {row.product ? (
                          <>
                            <input
                              className="input"
                              type="number"
                              min="0"
                              step="0.01"
                              value={row.item.price}
                              placeholder={row.listPrice !== null ? String(row.listPrice) : "цена"}
                              onChange={(e) => updateItem(index, { price: e.target.value })}
                              aria-label={`Цена, строка ${index + 1}`}
                              style={{ width: 120, textAlign: "right" }}
                            />
                            {row.ownPrice !== null && row.price === row.ownPrice && (
                              <div className="small" style={{ color: "var(--accent-ink)" }}>
                                цена клиента
                                {row.priceList !== null ? ` (прайс ${formatMoney(row.priceList)})` : ""}
                              </div>
                            )}
                            {row.listPrice !== null && row.price !== row.listPrice && (
                              <div className="small">
                                {row.ownPrice !== null ? "цена клиента" : "по прайсу"} {formatMoney(row.listPrice)}
                              </div>
                            )}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="num">{row.sum ? formatMoney(row.sum) : "—"}</td>
                      <td>
                        {items.length > 1 && (
                          <button type="button" className="btn ghost sm" onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}>
                            Убрать
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={6}>
                      <button type="button" className="btn ghost" onClick={() => setItems((prev) => [...prev, { productId: "", quantity: "", price: "" }])}>
                        + Добавить товар
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {rows
              .filter((row) => row.short && row.product)
              .map((row) => (
                <p key={row.product!.id} className="small neg" style={{ marginTop: 8 }}>
                  «{row.product!.name}»: на складе доступно только {formatQuantity(row.available ?? 0)} {unitShort(row.product!.unit)}. Уменьшите количество — заказать больше, чем есть,
                  нельзя.
                </p>
              ))}

            <div className="field" style={{ marginTop: 16 }}>
              <span className="lbl">Упаковка — как грузить</span>
              <div style={{ display: "flex", gap: 8 }}>
                {(Object.keys(PACKAGING_LABELS) as OrderPackaging[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="chip"
                    aria-pressed={effectivePackaging === value}
                    onClick={() => choosePackaging(value)}
                  >
                    {PACKAGING_LABELS[value]}
                  </button>
                ))}
              </div>
              <span className="small">Цена у россыпи и мешков своя — при смене упаковки товар и цена в заказе меняются сами.</span>
            </div>
          </section>

          <section className="card">
            <SectionHead n={3} done={false} title="Отгрузка" />
            <label className="field" style={{ maxWidth: 520 }}>
              <span className="lbl">Госномер машины</span>
              <input
                className="input"
                list="client-vehicles"
                value={vehicleNumber}
                onChange={(e) => setVehicleNumber(e.target.value)}
                maxLength={64}
                placeholder="Гос. номер, например 01 A 123 BC"
              />
              <datalist id="client-vehicles">
                {(knownVehicles?.clientId === clientId ? knownVehicles.numbers : []).map((number) => (
                  <option key={number} value={number} />
                ))}
              </datalist>
              <span className="small">Оператор весов увидит этот номер и не будет вводить его сам. Можно указать позже в карточке заказа.</span>
            </label>

            <label className="field" style={{ marginTop: 16, maxWidth: 520 }}>
              <span className="lbl">Комментарий (необязательно)</span>
              <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Доставка до 12 октября" />
            </label>
          </section>
        </div>

        <aside
          style={{
            position: "sticky",
            top: "calc(var(--topbar-height) + 16px)",
          }}
        >
          <div className="calc">
            <h2 style={{ marginBottom: 10 }}>Итог</h2>
            {!legalEntityId && <p className="small">Выберите клиента и юрлицо — здесь появится расчёт.</p>}
            {legalEntityId && finance && (
              <>
                <div className="calc-line">
                  <span className="small">Должен сейчас</span>
                  <span>{formatMoney(finance.debt)}</span>
                </div>
                {finance.reserved > 0 && (
                  <div className="calc-line">
                    <span className="small">В заказах, ещё не отгружено</span>
                    <span>{formatMoney(finance.reserved)}</span>
                  </div>
                )}
                {finance.limit !== null ? (
                  <>
                    <div className="calc-line">
                      <span className="small">Лимит</span>
                      <span>{formatMoney(finance.limit)}</span>
                    </div>
                    <div className="meter" style={{ margin: "6px 0 4px" }}>
                      <i
                        className={finance.debt + finance.reserved > finance.limit ? "over" : undefined}
                        style={{
                          width: `${Math.min(((finance.debt + finance.reserved) / finance.limit) * 100, 100)}%`,
                        }}
                      />
                    </div>
                    <div className="calc-line">
                      <span className="small">Можно ещё взять</span>
                      <span>{formatMoney(finance.available ?? 0)}</span>
                    </div>
                  </>
                ) : (
                  <p className="small" style={{ padding: "8px 0" }}>
                    Лимит для этого юрлица не установлен — согласование не потребуется.
                  </p>
                )}
              </>
            )}
            {legalEntityId && current && !finance && <p className="small">Суммы долга и лимита вам не показываются, но система их проверит.</p>}
            {legalEntityId && (
              <>
                <div className="calc-line" style={{ marginTop: finance ? 10 : 0 }}>
                  <span className="small">Этот заказ</span>
                  <span>{formatMoney(orderTotal)}</span>
                </div>
                {finance && finance.shortfall > 0 && (
                  <div className="calc-line">
                    <span className="small">Не хватает</span>
                    <span className="neg">−{formatMoney(finance.shortfall)}</span>
                  </div>
                )}
                <div className="calc-line total">
                  <span>Итого по заказу</span>
                  <span>{formatMoney(orderTotal)}</span>
                </div>
              </>
            )}
          </div>

          {current?.needsApproval && filledItems.length > 0 ? (
            <div className="alert">
              <StatusBadge tone="warning">Нужно согласование</StatusBadge>
              <p style={{ fontSize: 14, marginTop: 8 }}>
                {finance && finance.shortfall > 0 ? `Лимит превышен на ${formatMoney(finance.shortfall)}. ` : "Лимит превышен. "}
                Руководитель увидит заказ и решит — одобрить или отклонить.
              </p>
              <button type="button" className="btn pri wide" style={{ marginTop: 12 }} disabled={!canSubmit} onClick={() => submit(true)}>
                {isSubmitting ? "Отправляем..." : "Отправить на согласование"}
              </button>
            </div>
          ) : (
            <button type="button" className="btn pri wide" style={{ marginTop: 18 }} disabled={!canSubmit} onClick={() => submit(true)}>
              {isSubmitting ? "Создаём..." : "Создать заказ"}
            </button>
          )}
          <button type="button" className="btn wide" style={{ marginTop: 10 }} disabled={!canSubmit} onClick={() => submit(false)}>
            Сохранить черновик
          </button>

          {error && (
            <p className="small neg" style={{ marginTop: 12 }}>
              {error}
            </p>
          )}
          {savedDraft && (
            <Link href={`/orders/${savedDraft.id}`} className="btn wide" style={{ marginTop: 10 }}>
              Открыть заказ {savedDraft.orderNumber}
            </Link>
          )}
          {!step2Done && !savedDraft && (
            <p className="small" style={{ marginTop: 14, textAlign: "center" }}>
              {anyShort ? "Исправьте количество — на складе меньше, чем в заказе" : "Чтобы создать заказ, выберите клиента, юрлицо, склад и хотя бы один товар"}
            </p>
          )}
        </aside>
      </div>
    </main>
  );
}

/** A numbered form step: «1 Клиент», «2 Что отгружаем», «3 Отгрузка». */
function SectionHead({ n, done, title }: { n: number; done: boolean; title: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        marginBottom: 16,
      }}
    >
      <span className={done ? "sec-num done" : "sec-num"} aria-hidden>
        {done ? "✓" : n}
      </span>
      <h2>{title}</h2>
    </div>
  );
}
