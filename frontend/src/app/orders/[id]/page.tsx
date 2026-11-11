"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, PACKAGING_LABELS, type OrderRecord, type ShipmentRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { StatusBadge } from "@/components/status-badge";
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from "@/lib/order-status";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";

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

  const [showEditForm, setShowEditForm] = useState(false);
  const [editReason, setEditReason] = useState("");
  const [editComment, setEditComment] = useState("");

  const [shipments, setShipments] = useState<ShipmentRecord[]>([]);
  const [showShipForm, setShowShipForm] = useState(false);
  const [shipQuantities, setShipQuantities] = useState<Record<string, string>>({});
  // null = not editing; a string = the "Машина" line is being edited
  const [vehicleDraft, setVehicleDraft] = useState<string | null>(null);
  const [shipError, setShipError] = useState<string | null>(null);
  const [isShipping, setIsShipping] = useState(false);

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

  async function submitEdit(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setActionError(null);
    setIsActing(true);
    try {
      await api.requestOrderEdit(accessToken, params.id, { reason: editReason, comment: editComment || undefined });
      setShowEditForm(false);
      setEditReason("");
      setEditComment("");
      load();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Не удалось отправить запрос на изменение");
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

  return (
    <main>
      <AppHeader
        title={order ? `Заказ ${order.orderNumber}` : "Заказ"}
        subtitle={order ? `${order.client.name} · ${order.legalEntity.name}` : undefined}
        back={{ href: "/orders", label: "Все заказы" }}
      />

      {loadError && <p className="neg">{loadError}</p>}

      {order && (
        <>
          <div className="grid2" style={{ marginBottom: 24 }}>
            <section className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                <StatusBadge tone={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</StatusBadge>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {order.status === "DRAFT" && (
                    <button onClick={handleConfirm} disabled={isActing} className="btn pri">
                      Подтвердить
                    </button>
                  )}
                  {order.status === "CONFIRMED" && (
                    <button onClick={() => setShowEditForm((v) => !v)} disabled={isActing} className="btn">
                      Запросить изменение
                    </button>
                  )}
                  {(order.status === "DRAFT" || order.status === "CONFIRMED") && (
                    <button onClick={handleCancelClick} disabled={isActing} className="btn danger">
                      Отменить
                    </button>
                  )}
                </div>
              </div>
              <InfoLine label="Клиент">
                <Link href={`/clients/${order.client.id}`}>{order.client.name}</Link>
              </InfoLine>
              <InfoLine label="Юрлицо">
                {order.legalEntity.name} · ИНН {order.legalEntity.inn}
              </InfoLine>
              <InfoLine label="Менеджер">{order.assignedManager.fullName}</InfoLine>
              <InfoLine label="Склад">{order.warehouse.name}</InfoLine>
              {order.packaging && <InfoLine label="Как грузить">{PACKAGING_LABELS[order.packaging]}</InfoLine>}
              <InfoLine label="Машина">
                {vehicleDraft === null ? (
                  <>
                    {order.vehicleNumber ?? "не указана"}
                    {canChangeVehicle && (
                      <button type="button" onClick={() => setVehicleDraft(order.vehicleNumber ?? "")} className="btn sm ghost" style={{ marginLeft: 10 }}>
                        {order.vehicleNumber ? "Изменить" : "Указать"}
                      </button>
                    )}
                  </>
                ) : (
                  <form onSubmit={saveVehicle} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <input className="input" value={vehicleDraft} onChange={(e) => setVehicleDraft(e.target.value)} maxLength={64} placeholder="01 A 123 BC" autoFocus style={{ width: 180 }} />
                    <button type="submit" className="btn pri">
                      Сохранить
                    </button>
                    <button type="button" onClick={() => setVehicleDraft(null)} className="btn ghost">
                      Отмена
                    </button>
                  </form>
                )}
              </InfoLine>
              <InfoLine label="Создан">{formatDateTime(order.createdAt)}</InfoLine>
              {order.comment && <InfoLine label="Комментарий">{order.comment}</InfoLine>}
            </section>

            <section className="card">
              <div className="small">Сумма заказа</div>
              <div className="kpi-value">{formatMoney(total)}</div>
              <div className="small" style={{ marginTop: 14 }}>
                Отгружено на {formatMoney(shippedTotal)} — {shippedPercent}%
              </div>
              <div className="meter">
                <i style={{ width: `${shippedPercent}%` }} />
              </div>
              <div className="small" style={{ marginTop: 10 }}>
                Осталось отгрузить на {formatMoney(Math.max(total - shippedTotal, 0))}
              </div>
            </section>
          </div>

          {showCancelForm && (
            <form onSubmit={submitCancel} className="card" style={{ marginBottom: 24, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
              <label className="field" style={{ flex: 1, minWidth: 240 }}>
                <span className="lbl">Причина отмены — заказ уйдёт на согласование</span>
                <input className="input" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} required />
              </label>
              <button type="submit" disabled={isActing} className="btn pri">
                Отправить на согласование
              </button>
            </form>
          )}

          {showEditForm && (
            <form onSubmit={submitEdit} className="card" style={{ marginBottom: 24, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
              <label className="field" style={{ flex: 1, minWidth: 220 }}>
                <span className="lbl">Причина изменения</span>
                <input className="input" value={editReason} onChange={(e) => setEditReason(e.target.value)} required />
              </label>
              <label className="field" style={{ flex: 1, minWidth: 220 }}>
                <span className="lbl">Новый комментарий к заказу</span>
                <input className="input" value={editComment} onChange={(e) => setEditComment(e.target.value)} />
              </label>
              <button type="submit" disabled={isActing} className="btn pri">
                Отправить на согласование
              </button>
            </form>
          )}

          {actionError && <p className="neg" style={{ marginBottom: 16 }}>{actionError}</p>}

          <section className="card" style={{ marginBottom: 24 }}>
            <h2 style={{ marginBottom: 14 }}>Товары</h2>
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
                        {formatQuantity(Number(item.quantity))} {item.unit}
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
          </section>

          <section className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14 }}>
              <h2>Отгрузки</h2>
              {canShip && (
                <button onClick={() => setShowShipForm((v) => !v)} disabled={isShipping} className="btn pri">
                  Оформить отгрузку
                </button>
              )}
            </div>

            {showShipForm && (
              <form onSubmit={submitShipment} style={{ marginBottom: 20, padding: 18, borderRadius: "var(--radius-lg)", background: "var(--surface-2)" }}>
                <div className="lbl" style={{ marginBottom: 10 }}>Сколько отгружаем</div>
                {order.items.map((item) => {
                  const remaining = Number(item.quantity) - (shippedByItem[item.id] ?? 0);
                  if (remaining <= 0) return null;
                  return (
                    <label key={item.id} style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        {item.product.name}
                        <span className="small">
                          {" "}
                          · осталось {formatQuantity(remaining)} {item.unit}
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
                        onChange={(e) => setShipQuantities((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        style={{ width: 140 }}
                      />
                    </label>
                  );
                })}

                <button type="submit" disabled={isShipping} className="btn pri" style={{ marginTop: 14 }}>
                  {isShipping ? "Оформление..." : "Отгрузить"}
                </button>
                {shipError && <p className="neg" style={{ marginTop: 10 }}>{shipError}</p>}
              </form>
            )}

            {shipments.length === 0 ? (
              <p className="small">Отгрузок пока нет</p>
            ) : (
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
                      <td style={{ whiteSpace: "normal" }}>
                        {s.items.map((i) => `${i.orderItem.product.name}: ${formatQuantity(Number(i.quantity))}`).join(", ")}
                      </td>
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
            )}
          </section>
        </>
      )}
    </main>
  );
}

function InfoLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", gap: 12, padding: "7px 0", borderTop: "1px solid var(--border)" }}>
      <span className="small" style={{ width: 120, flexShrink: 0 }}>
        {label}
      </span>
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{children}</span>
    </div>
  );
}
