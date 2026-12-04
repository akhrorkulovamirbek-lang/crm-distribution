"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, PACKAGING_LABELS, type CreditPreview, type OrderRecord, type ShipmentRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { PaymentDialog } from "@/components/client-actions";
import { EditOrderDialog } from "@/components/orders/edit-order-dialog";
import { Banknote, FileText, Pencil, Repeat, Truck } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from "@/lib/order-status";
import { formatCompact, formatDateTime, formatMoney, formatQuantity, unitShort } from "@/lib/format";

export default function OrderDetailPage() {
  return (
    <Suspense
      fallback={
        <main style={{ padding: 32 }}>
          <p>Загрузка...</p>
        </main>
      }
    >
      <OrderDetailContent />
    </Suspense>
  );
}

function OrderDetailContent() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const params = useParams<{ id: string }>();

  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isActing, setIsActing] = useState(false);

  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");


  const [shipments, setShipments] = useState<ShipmentRecord[]>([]);
  const [showShipForm, setShowShipForm] = useState(false);
  const [dialog, setDialog] = useState<"edit" | "payment" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [shipQuantities, setShipQuantities] = useState<Record<string, string>>({});
  // null = not editing; a string = the "Машина" line is being edited
  const [vehicleDraft, setVehicleDraft] = useState<string | null>(null);
  const [shipError, setShipError] = useState<string | null>(null);
  const [isShipping, setIsShipping] = useState(false);
  // the client's settlements beside the order: debt, already promised, limit
  const [finance, setFinance] = useState<CreditPreview["finance"]>(null);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .getOrder(accessToken, params.id)
      .then(setOrder)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, params.id]);

  const loadShipments = useCallback(() => {
    if (!accessToken) return;
    api
      .listShipments(accessToken, params.id)
      .then(setShipments)
      .catch(() => undefined);
  }, [accessToken, params.id]);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(load, [load]);
  useEffect(loadShipments, [loadShipments]);

  const legalEntityId = order?.legalEntityId;
  useEffect(() => {
    if (!accessToken || !legalEntityId) return;
    api
      .previewCredit(accessToken, { legalEntityId, items: [] })
      .then((preview) => setFinance(preview.finance))
      .catch(() => undefined);
  }, [accessToken, legalEntityId, order?.status]);

  async function saveVehicle(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || vehicleDraft === null) return;
    setActionError(null);
    try {
      setOrder(await api.setOrderVehicle(accessToken, params.id, vehicleDraft));
      setVehicleDraft(null);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось сохранить машину");
    }
  }

  async function submitShipment(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    const items = Object.entries(shipQuantities)
      .filter(([, qty]) => qty && Number(qty) > 0)
      .map(([orderItemId, qty]) => ({ orderItemId, quantity: Number(qty) }));
    if (items.length === 0) return;
    setShipError(null);
    setIsShipping(true);
    try {
      await api.createShipment(accessToken, params.id, { items });
      setShipQuantities({});
      setShowShipForm(false);
      load();
      loadShipments();
    } catch (err) {
      setShipError(err instanceof ApiError ? err.message : "Не удалось оформить отгрузку");
    } finally {
      setIsShipping(false);
    }
  }

  async function handleConfirm() {
    if (!accessToken) return;
    setActionError(null);
    setIsActing(true);
    try {
      await api.confirmOrder(accessToken, params.id);
      load();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось подтвердить заказ");
    } finally {
      setIsActing(false);
    }
  }

  // DRAFT has no commitment yet, so it cancels right away. A CONFIRMED order routes through
  // Approval instead (§36), which needs a reason — hence the inline form only for that case.
  function handleCancelClick() {
    if (!order) return;
    if (order.status === "DRAFT") {
      submitCancel(undefined);
    } else {
      setShowCancelForm((v) => !v);
    }
  }

  async function submitCancel(e: FormEvent | undefined) {
    e?.preventDefault();
    if (!accessToken) return;
    setActionError(null);
    setIsActing(true);
    try {
      await api.cancelOrder(accessToken, params.id, cancelReason || undefined);
      setShowCancelForm(false);
      setCancelReason("");
      load();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось отменить заказ");
    } finally {
      setIsActing(false);
    }
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const shippedByItem: Record<string, number> = {};
  for (const shipment of shipments) {
    for (const item of shipment.items) {
      shippedByItem[item.orderItemId] = (shippedByItem[item.orderItemId] ?? 0) + Number(item.quantity);
    }
  }
  const canChangeVehicle = can("orders.edit") && order !== null && !["CLOSED", "CANCELLED", "REJECTED"].includes(order.status);
  const canShip = order?.status === "CONFIRMED" || order?.status === "PARTIALLY_SHIPPED";

  const total = order ? order.items.reduce((sum, item) => sum + Number(item.amount), 0) : 0;
  const shippedTotal = order ? order.items.reduce((sum, item) => sum + (shippedByItem[item.id] ?? 0) * Number(item.price), 0) : 0;
  const shippedPercent = total > 0 ? Math.min(Math.round((shippedTotal / total) * 100), 100) : 0;

  const finished = order ? ["CANCELLED", "REJECTED"].includes(order.status) : false;
  // Создан → Подтверждён → Отгрузка → Закрыт: which step the order is on
  const currentStep = !order ? 0 : order.status === "CLOSED" ? 4 : ["CONFIRMED", "READY_TO_SHIP", "PARTIALLY_SHIPPED"].includes(order.status) ? 2 : 1;
  const steps = order
    ? [
        { label: "Создан", note: formatDateTime(order.createdAt) },
        {
          label: "Подтверждён",
          note: currentStep > 1 ? "резерв на складе" : order.status === "PENDING_APPROVAL" ? "ждёт согласования" : "ждёт подтверждения",
        },
        {
          label: "Отгрузка",
          note: currentStep > 2 ? "отгружено полностью" : currentStep === 2 ? `отгружено ${shippedPercent}%` : "после подтверждения",
        },
        {
          label: "Закрыт",
          note: currentStep > 3 ? "всё отгружено" : "после полной отгрузки",
        },
      ]
    : [];
  const limitUsed = finance && finance.limit ? Math.min(Math.round(((finance.debt + finance.reserved) / finance.limit) * 100), 100) : null;

  return (
    <main>
      <AppHeader
        title={order ? `Заказ ${order.orderNumber}` : "Заказ"}
        titleAside={order && <StatusBadge tone={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</StatusBadge>}
        subtitle={order ? `Создан ${formatDateTime(order.createdAt)} · менеджер ${order.assignedManager.fullName}` : undefined}
        back={{ href: "/orders", label: "Заказы" }}
        actions={
          order && (
            <>
              {/* the next step first, then what is often done with an order — all right here */}
              {order.status === "DRAFT" && (
                <button onClick={handleConfirm} disabled={isActing} className="btn pri">
                  Подтвердить
                </button>
              )}
              {canShip && can("orders.edit") && (
                <button
                  onClick={() => {
                    setShowShipForm(true);
                    setTimeout(() => document.getElementById("shipments")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                  }}
                  className="btn pri"
                >
                  <Truck size={16} aria-hidden /> Отгрузить
                </button>
              )}
              {!finished && order.status !== "CLOSED" && can("orders.edit") && (
                <button onClick={() => setDialog("edit")} disabled={isActing} className="btn">
                  <Pencil size={16} aria-hidden /> Изменить
                </button>
              )}
              {can("finance.payment.create") && (
                <button onClick={() => setDialog("payment")} className="btn">
                  <Banknote size={16} aria-hidden /> Оплата
                </button>
              )}
              {shipments.length > 0 && (
                <Link href={`/shipments/${shipments[0].id}/print`} className="btn">
                  <FileText size={16} aria-hidden /> Накладная
                </Link>
              )}
              {can("orders.create") && (
                <Link href={`/orders/new?repeat=${order.id}`} className="btn ghost" title="Новый заказ с тем же клиентом, товарами и машиной">
                  <Repeat size={16} aria-hidden /> Повторить
                </Link>
              )}
              {(order.status === "DRAFT" || order.status === "CONFIRMED") && (
                <button onClick={handleCancelClick} disabled={isActing} className="btn danger">
                  Отменить заказ
                </button>
              )}
            </>
          )
        }
      />

      {loadError && <p className="neg">{loadError}</p>}

      {order && (
        <>
          {finished ? (
            <p className="alert danger" style={{ marginTop: 0, marginBottom: 20 }}>
              {order.status === "CANCELLED" ? "Заказ отменён." : "Заказ отклонён при согласовании."} Резерв на складе снят.
            </p>
          ) : (
            <ol className="steps" aria-label="Ход заказа">
              {steps.map((step, index) => {
                const state = index < currentStep ? "done" : index === currentStep ? "on" : "";
                return (
                  <li key={step.label} className={`step ${state}`} aria-current={state === "on" ? "step" : undefined}>
                    <b aria-hidden>{state === "done" ? "✓" : index + 1}</b>
                    <span>
                      {step.label}
                      <small>{step.note}</small>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          {showCancelForm && (
            <form
              onSubmit={submitCancel}
              className="card"
              style={{
                marginBottom: 24,
                display: "flex",
                gap: 12,
                alignItems: "flex-end",
                flexWrap: "wrap",
              }}
            >
              <label className="field" style={{ flex: 1, minWidth: 240 }}>
                <span className="lbl">Причина отмены — заказ уйдёт на согласование</span>
                <input className="input" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} required />
              </label>
              <button type="submit" disabled={isActing} className="btn pri">
                Отправить на согласование
              </button>
            </form>
          )}

          {note && <p className="small" style={{ color: "var(--success)", margin: "0 0 14px" }}>{note}</p>}
          {dialog === "edit" && (
            <EditOrderDialog
              order={order}
              onClose={() => setDialog(null)}
              onSaved={(message) => {
                setDialog(null);
                setNote(message);
                load();
              }}
            />
          )}
          {dialog === "payment" && (
            <PaymentDialog
              client={{ id: order.client.id, name: order.client.name }}
              onClose={() => setDialog(null)}
              onDone={(message) => {
                setDialog(null);
                setNote(message);
                load();
              }}
            />
          )}

          {actionError && (
            <p className="neg" style={{ marginBottom: 16 }}>
              {actionError}
            </p>
          )}

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "flex-start",
              gap: 16,
            }}
          >
            <div
              style={{
                flex: "3 1 560px",
                minWidth: 0,
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <section className="card" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <h2>Детали заказа</h2>
                <dl className="facts">
                  <div>
                    <dt>Клиент</dt>
                    <dd>
                      <Link href={`/clients/${order.client.id}`}>{order.client.name}</Link>
                    </dd>
                  </div>
                  <div>
                    <dt>Юрлицо</dt>
                    <dd>
                      {order.legalEntity.name}
                      <div className="small" style={{ fontWeight: 400 }}>
                        ИНН {order.legalEntity.inn}
                      </div>
                    </dd>
                  </div>
                  <div>
                    <dt>Склад</dt>
                    <dd>{order.warehouse.name}</dd>
                  </div>
                  {order.packaging && (
                    <div>
                      <dt>Упаковка</dt>
                      <dd>{PACKAGING_LABELS[order.packaging]}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Машина</dt>
                    <dd>
                      {vehicleDraft === null ? (
                        <>
                          {order.vehicleNumber ?? <span className="muted">не указана</span>}
                          {canChangeVehicle && (
                            <button
                              type="button"
                              onClick={() => setVehicleDraft(order.vehicleNumber ?? "")}
                              className="btn sm ghost"
                              style={{
                                marginLeft: 6,
                                color: "var(--accent-ink)",
                              }}
                            >
                              {order.vehicleNumber ? "Изменить" : "Указать"}
                            </button>
                          )}
                        </>
                      ) : (
                        <form onSubmit={saveVehicle} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <input
                            className="input"
                            value={vehicleDraft}
                            onChange={(e) => setVehicleDraft(e.target.value)}
                            maxLength={64}
                            placeholder="01 A 123 BC"
                            autoFocus
                            style={{ width: 150 }}
                            aria-label="Госномер машины"
                          />
                          <button type="submit" className="btn pri sm">
                            Сохранить
                          </button>
                          <button type="button" onClick={() => setVehicleDraft(null)} className="btn ghost sm">
                            Отмена
                          </button>
                        </form>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Сумма</dt>
                    <dd>{formatMoney(total)}</dd>
                  </div>
                  {order.desiredShipmentDate && (
                    <div>
                      <dt>Дата отгрузки</dt>
                      <dd>{new Date(order.desiredShipmentDate).toLocaleDateString("ru-RU")}</dd>
                    </div>
                  )}
                  {order.comment && (
                    <div style={{ gridColumn: "1 / -1" }}>
                      <dt>Комментарий</dt>
                      <dd style={{ fontWeight: 400 }}>{order.comment}</dd>
                    </div>
                  )}
                </dl>
                <div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 12,
                      flexWrap: "wrap",
                    }}
                  >
                    <span>
                      Отгружено на <strong>{formatMoney(shippedTotal)}</strong> из {formatMoney(total)}
                    </span>
                    <span className="small">осталось {formatMoney(Math.max(total - shippedTotal, 0))}</span>
                  </div>
                  <div className="meter" style={{ height: 10, borderRadius: 5 }}>
                    <i style={{ width: `${shippedPercent}%` }} />
                  </div>
                </div>
              </section>

              {actionError && <p className="neg">{actionError}</p>}

              <section className="panel">
                <div className="panel-head">
                  <h2>Товары</h2>
                </div>
                <div style={{ overflowX: "auto" }}>
                  <table className="tight">
                    <thead>
                      <tr>
                        <th>Товар</th>
                        <th className="num">Заказано</th>
                        <th className="num">Отгружено</th>
                        <th className="num">Осталось</th>
                        <th className="num">Цена</th>
                        <th className="num">Сумма</th>
                      </tr>
                    </thead>
                    <tbody>
                      {order.items.map((item) => {
                        const shipped = shippedByItem[item.id] ?? 0;
                        return (
                          <tr key={item.id}>
                            <td>
                              {item.product.name}
                              <div className="small">{item.product.sku}</div>
                            </td>
                            <td className="num">
                              {formatQuantity(Number(item.quantity))} {unitShort(item.unit)}
                            </td>
                            <td className="num">{formatQuantity(shipped)}</td>
                            <td className="num">{formatQuantity(Math.max(Number(item.quantity) - shipped, 0))}</td>
                            <td className="num">
                              {formatMoney(Number(item.price))}
                              {item.listPrice !== null && Number(item.listPrice) !== Number(item.price) && (
                                <div className="small">по прайсу {formatMoney(Number(item.listPrice))}</div>
                              )}
                            </td>
                            <td className="num">{formatMoney(Number(item.amount))}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={5}>
                          <strong>Итого</strong>
                        </td>
                        <td className="num">
                          <strong>{formatMoney(total)}</strong>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>

              <section className="panel" id="shipments">
                <div className="panel-head">
                  <h2>Отгрузки по этому заказу</h2>
                  <span className="small">· вес с весовой</span>
                  <span className="app-spacer" />
                  {canShip && (
                    <button onClick={() => setShowShipForm((v) => !v)} disabled={isShipping} className="btn dark">
                      Оформить отгрузку
                    </button>
                  )}
                </div>

                {showShipForm && (
                  <form
                    onSubmit={submitShipment}
                    style={{
                      padding: "16px 20px",
                      background: "var(--surface-head)",
                      borderBottom: "1px solid var(--border-strong)",
                    }}
                  >
                    <div className="lbl" style={{ marginBottom: 10 }}>
                      Сколько отгружаем
                    </div>
                    {order.items.map((item) => {
                      const remaining = Number(item.quantity) - (shippedByItem[item.id] ?? 0);
                      if (remaining <= 0) return null;
                      return (
                        <label
                          key={item.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 12,
                            marginBottom: 10,
                          }}
                        >
                          <span style={{ flex: 1, minWidth: 0 }}>
                            {item.product.name}
                            <span className="small">
                              {" "}
                              · осталось {formatQuantity(remaining)} {unitShort(item.unit)}
                            </span>
                          </span>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            max={remaining}
                            step="0.001"
                            placeholder="0"
                            value={shipQuantities[item.id] ?? ""}
                            onChange={(e) =>
                              setShipQuantities((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            style={{ width: 140 }}
                          />
                        </label>
                      );
                    })}

                    <button type="submit" disabled={isShipping} className="btn pri" style={{ marginTop: 14 }}>
                      {isShipping ? "Оформление..." : "Отгрузить"}
                    </button>
                    {shipError && (
                      <p className="neg" style={{ marginTop: 10 }}>
                        {shipError}
                      </p>
                    )}
                  </form>
                )}

                {shipments.length === 0 ? (
                  <p className="small" style={{ padding: "16px 20px" }}>
                    Отгрузок пока нет
                  </p>
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="tight">
                      <thead>
                        <tr>
                          <th>Дата</th>
                          <th>Товары</th>
                          <th>Машина</th>
                          <th className="num">Вес на весах</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {shipments.map((s) => (
                          <tr key={s.id}>
                            <td>{formatDateTime(s.shippedAt)}</td>
                            <td style={{ whiteSpace: "normal" }}>{s.items.map((i) => `${i.orderItem.product.name}: ${formatQuantity(Number(i.quantity))}`).join(", ")}</td>
                            <td>{s.vehicleNumber ?? "—"}</td>
                            <td className="num">
                              {s.weighing?.netWeight ? (
                                <>
                                  {formatQuantity(Number(s.weighing.netWeight))} т
                                  <div className="small">
                                    {formatQuantity(Number(s.weighing.tareWeight))} → {formatQuantity(Number(s.weighing.grossWeight))} т
                                  </div>
                                </>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="num">
                              <Link href={`/shipments/${s.id}/print`} className="btn sm">
                                Накладная
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            <aside
              style={{
                flex: "1 1 280px",
                minWidth: 0,
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              {finance && (
                <section className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <h2>Расчёты клиента</h2>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <span className="muted">Долг сейчас</span>
                    <strong className={finance.debt > 0 ? undefined : "muted"}>{formatCompact(finance.debt)}</strong>
                  </div>
                  {finance.reserved > 0 && (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 12,
                      }}
                    >
                      <span className="muted">В заказах, ещё не отгружено</span>
                      <strong>{formatCompact(finance.reserved)}</strong>
                    </div>
                  )}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <span className="muted">Кредитный лимит</span>
                    <strong>{finance.limit !== null ? formatCompact(finance.limit) : "не задан"}</strong>
                  </div>
                  {limitUsed !== null && (
                    <div className="meter" style={{ marginTop: 0 }}>
                      <i className={limitUsed >= 100 ? "over" : limitUsed >= 80 ? "warn" : undefined} style={{ width: `${limitUsed}%` }} />
                    </div>
                  )}
                  {finance.limit !== null && (
                    <span style={{ alignSelf: "flex-start" }}>
                      {/* the badge reads the same figure as the meter above it */}
                      {finance.available !== null && finance.available < 0 ? (
                        <StatusBadge tone="danger">Лимит превышен на {formatCompact(-finance.available)}</StatusBadge>
                      ) : limitUsed !== null && limitUsed >= 100 ? (
                        <StatusBadge tone="danger">Лимит превышен</StatusBadge>
                      ) : limitUsed !== null && limitUsed >= 80 ? (
                        <StatusBadge tone="warning">Лимит почти исчерпан</StatusBadge>
                      ) : (
                        <StatusBadge tone="success">В пределах лимита</StatusBadge>
                      )}
                    </span>
                  )}
                  <Link href={`/clients/${order.client.id}`} style={{ fontWeight: 600, marginTop: 4 }}>
                    Карточка клиента →
                  </Link>
                </section>
              )}
              <section className="card" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <h2 style={{ marginBottom: 6 }}>Кто ведёт</h2>
                <div className="kv">
                  <span>Менеджер</span>
                  <span>{order.assignedManager.fullName}</span>
                </div>
                <div className="kv">
                  <span>Регион</span>
                  <span>{order.region.name}</span>
                </div>
                <div className="kv" style={{ borderBottom: "none" }}>
                  <span>Изменён</span>
                  <span>{formatDateTime(order.updatedAt)}</span>
                </div>
              </section>
            </aside>
          </div>
        </>
      )}
    </main>
  );
}
