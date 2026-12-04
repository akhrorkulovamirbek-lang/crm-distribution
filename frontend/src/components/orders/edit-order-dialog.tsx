"use client";

import { useState, type FormEvent } from "react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, PACKAGING_LABELS, type OrderPackaging, type OrderRecord } from "@/lib/api-client";
import { formatMoney, formatQuantity, unitShort } from "@/lib/format";

/** "Изменить" from the order list. Truck and packaging change at once; a draft's quantities and
 * comment too. On a confirmed order, quantities and comment become a request for approval —
 * they move the stock reservation and what the client owes. */
export function EditOrderDialog({ order, onClose, onSaved }: { order: OrderRecord; onClose: () => void; onSaved: (note: string) => void }) {
  const { accessToken } = useAuth();
  const isDraft = order.status === "DRAFT";
  const [vehicle, setVehicle] = useState(order.vehicleNumber ?? "");
  const [packaging, setPackaging] = useState<OrderPackaging | "">(order.packaging ?? "");
  const [comment, setComment] = useState(order.comment ?? "");
  const [quantities, setQuantities] = useState<Record<string, string>>(Object.fromEntries(order.items.map((i) => [i.id, String(Number(i.quantity))])));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const quantityChanged = order.items.some((i) => Number(quantities[i.id]) !== Number(i.quantity));
  const commentChanged = comment.trim() !== (order.comment ?? "");
  const needsApproval = !isDraft && (quantityChanged || commentChanged);
  const newTotal = order.items.reduce((sum, i) => sum + Number(i.price) * (Number(quantities[i.id]) || 0), 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setError(null);
    setIsSaving(true);
    try {
      const result = await api.updateOrderDetails(accessToken, order.id, {
        vehicleNumber: vehicle,
        packaging,
        comment: commentChanged ? comment : undefined,
        items: quantityChanged ? order.items.map((i) => ({ orderItemId: i.id, quantity: Number(quantities[i.id]) })) : undefined,
        reason: needsApproval ? reason : undefined,
      });
      onSaved(
        result.approvalRequested
          ? `Заказ ${order.orderNumber}: машина и упаковка сохранены, изменение количества отправлено на согласование.`
          : `Заказ ${order.orderNumber} сохранён.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <form className="modal card" onSubmit={submit} role="dialog" aria-label={`Изменить заказ ${order.orderNumber}`}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, marginBottom: 4 }}>
          <h2>Заказ {order.orderNumber}</h2>
          <button type="button" className="btn sm ghost" onClick={onClose} aria-label="Закрыть">
            ✕
          </button>
        </div>
        <p className="small" style={{ marginBottom: 16 }}>
          {order.client.name} · {order.legalEntity.name}
        </p>

        <div className="grid2" style={{ gap: 14, marginBottom: 14 }}>
          <label className="field">
            <span className="lbl">Машина</span>
            <input className="input" value={vehicle} onChange={(e) => setVehicle(e.target.value)} maxLength={64} placeholder="01 A 123 BC" />
          </label>
          <div className="field">
            <span className="lbl">Упаковка</span>
            <div style={{ display: "flex", gap: 8 }}>
              {(Object.keys(PACKAGING_LABELS) as OrderPackaging[]).map((value) => (
                <button key={value} type="button" className="chip" aria-pressed={packaging === value} onClick={() => setPackaging(packaging === value ? "" : value)}>
                  {PACKAGING_LABELS[value]}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="lbl" style={{ marginBottom: 6 }}>Количество</div>
        {order.items.map((item) => (
          <label key={item.id} style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
            <span style={{ flex: 1 }}>
              {item.product.name}
              <span className="small"> · {formatMoney(Number(item.price))} за {unitShort(item.unit)}</span>
            </span>
            <input
              className="input"
              type="number"
              min="0.001"
              step="0.001"
              value={quantities[item.id]}
              onChange={(e) => setQuantities({ ...quantities, [item.id]: e.target.value })}
              required
              style={{ width: 120, textAlign: "right" }}
            />
            <span className="small" style={{ width: 50 }}>
              {unitShort(item.unit)}
            </span>
          </label>
        ))}
        {quantityChanged && <p className="small">Новая сумма заказа: {formatMoney(newTotal)}</p>}

        <label className="field" style={{ marginTop: 12 }}>
          <span className="lbl">Комментарий</span>
          <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
        </label>

        {needsApproval && (
          <div className="alert" style={{ marginTop: 14 }}>
            <p className="small" style={{ marginBottom: 8 }}>
              Заказ уже подтверждён: изменение {quantityChanged ? "количества" : "комментария"} уйдёт руководству на согласование и вступит в силу после одобрения.
              Машина и упаковка сохранятся сразу.
            </p>
            <label className="field">
              <span className="lbl">Причина изменения</span>
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} placeholder="Клиент попросил увеличить объём" />
            </label>
          </div>
        )}

        {error && <p className="neg" style={{ marginTop: 10 }}>{error}</p>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn pri" disabled={isSaving}>
            {isSaving ? "Сохранение..." : needsApproval ? "Сохранить и отправить на согласование" : "Сохранить"}
          </button>
        </div>
        <p className="small" style={{ marginTop: 10 }}>
          Сейчас: {formatQuantity(order.items.reduce((s, i) => s + Number(i.quantity), 0))} · на {formatMoney(order.items.reduce((s, i) => s + Number(i.amount), 0))}
        </p>
      </form>
    </div>
  );
}
