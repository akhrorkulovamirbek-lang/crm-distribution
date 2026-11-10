"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, PACKAGING_LABELS, type WaybillData } from "@/lib/api-client";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";

export default function WaybillPrintPage() {
  return (
    <Suspense fallback={<p style={{ padding: 32 }}>Загрузка...</p>}>
      <WaybillContent />
    </Suspense>
  );
}

/** The printed waybill ("накладная") for one shipment. No app shell: the page is the sheet of
 * paper, and "Печать" hands it to the browser, which can also save it as PDF. */
function WaybillContent() {
  const { user, accessToken, isLoading, can } = useAuth();
  // The weighbridge operator has no access to orders, so reads the waybill through the weighbridge.
  const viaWeighbridge = !can("orders.view") && can("weighing.view");
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<WaybillData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!accessToken) return;
    (viaWeighbridge ? api.getWeighingWaybill(accessToken, params.id) : api.getWaybill(accessToken, params.id))
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, params.id, viaWeighbridge]);

  if (error) return <p style={{ padding: 32 }}>{error}</p>;
  if (!data) return <p style={{ padding: 32 }}>Загрузка...</p>;

  const { shipment, order } = data;
  const lines = shipment.items.map((item) => {
    const orderItem = order.items.find((i) => i.id === item.orderItemId);
    const quantity = Number(item.quantity);
    const price = Number(orderItem?.price ?? 0);
    return { id: item.id, name: item.orderItem.product.name, sku: item.orderItem.product.sku, unit: orderItem?.unit ?? "", quantity, price, amount: quantity * price };
  });
  const total = lines.reduce((sum, line) => sum + line.amount, 0);

  return (
    <div className="print-wrap">
      <div className="print-actions no-print">
        <Link href={viaWeighbridge ? "/weighing" : `/orders/${order.id}`} className="btn">
          {viaWeighbridge ? "← На весовую" : "← К заказу"}
        </Link>
        <button onClick={() => window.print()} className="btn pri">
          Печать / сохранить в PDF
        </button>
      </div>

      <article className="print-sheet">
        <header className="doc-head">
          <div>
            <h1>Накладная № {data.number}</h1>
            <div className="doc-date">от {formatDateTime(shipment.shippedAt)}</div>
          </div>
          <div className="doc-seller">
            <span className="doc-label">Поставщик</span>
            {data.organizationName}
          </div>
        </header>

        <section className="doc-parties">
          <div>
            <span className="doc-label">Клиент</span>
            <strong>{order.client.name}</strong>
          </div>
          <div>
            <span className="doc-label">Покупатель (юрлицо)</span>
            <strong>{order.legalEntity.name}</strong>
            ИНН {order.legalEntity.inn}
          </div>
        </section>

        <section className="doc-facts">
          <div>
            <span className="doc-label">Основание</span>
            Заказ {order.orderNumber}
          </div>
          <div>
            <span className="doc-label">Склад</span>
            {order.warehouse.name}
          </div>
          <div>
            <span className="doc-label">Машина</span>
            {shipment.vehicleNumber ?? "—"}
          </div>
          {order.packaging && (
            <div>
              <span className="doc-label">Отгрузка</span>
              {PACKAGING_LABELS[order.packaging]}
            </div>
          )}
          {order.outlet && (
            <div>
              <span className="doc-label">Куда</span>
              {order.outlet.name}
            </div>
          )}
        </section>

        {shipment.weighing?.netWeight && (
          <section className="doc-weights">
            <div>
              <span className="doc-label">Тара (пустая)</span>
              <b>{formatQuantity(Number(shipment.weighing.tareWeight))} т</b>
            </div>
            <div>
              <span className="doc-label">Брутто (гружёная)</span>
              <b>{formatQuantity(Number(shipment.weighing.grossWeight))} т</b>
            </div>
            <div className="net">
              <span className="doc-label">Нетто (товар)</span>
              <b>{formatQuantity(Number(shipment.weighing.netWeight))} т</b>
            </div>
          </section>
        )}

        <table className="doc-lines">
          <thead>
            <tr>
              <th>№</th>
              <th>Товар</th>
              <th>Артикул</th>
              <th className="r">Кол-во</th>
              <th>Ед.</th>
              <th className="r">Цена</th>
              <th className="r">Сумма</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={line.id}>
                <td>{index + 1}</td>
                <td>{line.name}</td>
                <td>{line.sku}</td>
                <td className="r">{formatQuantity(line.quantity)}</td>
                <td>{line.unit}</td>
                <td className="r">{formatMoney(line.price)}</td>
                <td className="r">{formatMoney(line.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={6} className="r">
                Итого
              </td>
              <td className="r">{formatMoney(total)}</td>
            </tr>
          </tfoot>
        </table>

        {shipment.comment && <p className="doc-note">Комментарий: {shipment.comment}</p>}

        <div className="doc-signs">
          <div>
            <span className="doc-label">Отпустил</span>
            <span className="doc-line" />
            <small>подпись, Ф.И.О.</small>
          </div>
          <div>
            <span className="doc-label">Принял</span>
            <span className="doc-line" />
            <small>подпись, Ф.И.О.</small>
          </div>
        </div>
      </article>
    </div>
  );
}
