"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, PACKAGING_LABELS, type WeighingOrderLine, type WeighingRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { StatusBadge } from "@/components/status-badge";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";

const tonnes = (value: string | number | null) => (value === null ? "—" : `${formatQuantity(Number(value))} т`);
const time = (iso: string) => new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

/** The plant's weighbridge, in the order a truck goes through it: order taken → truck arrives
 * and waits on the parking lot → (client owes nothing) empty weighing → loading → loaded
 * weighing → waybill for the driver. */
export default function WeighingPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const canWeigh = can("weighing.manage");
  const canArrive = can("weighing.arrive");
  const canRelease = can("weighing.release");

  const [weighings, setWeighings] = useState<WeighingRecord[]>([]);
  const [lines, setLines] = useState<WeighingOrderLine[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listWeighings(accessToken)
      .then(setWeighings)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
    if (canArrive || canWeigh) api.listWeighingOrderLines(accessToken).then(setLines).catch(() => undefined);
  }, [accessToken, canArrive, canWeigh]);

  useEffect(load, [load]);

  // Payments arrive while trucks wait — refresh every half minute so a paid-up truck turns green.
  useEffect(() => {
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const queued = weighings.filter((w) => w.status === "QUEUED");
  const loading = weighings.filter((w) => w.status === "LOADING");
  const finished = weighings.filter((w) => w.status === "COMPLETED" || w.status === "CANCELLED").reverse();
  const shippedTonnes = finished.reduce((sum, w) => sum + (w.status === "COMPLETED" ? Number(w.netWeight ?? 0) : 0), 0);
  const onSiteByLine = new Map<string, number>();
  for (const w of [...queued, ...loading]) onSiteByLine.set(w.orderItem.id, (onSiteByLine.get(w.orderItem.id) ?? 0) + 1);
  const lineOf = (w: WeighingRecord) => lines.find((l) => l.orderItemId === w.orderItem.id);

  return (
    <main className="weigh">
      <AppHeader
        title="Весовая"
        subtitle={`На парковке: ${queued.length} · на погрузке: ${loading.length} · отгружено за сутки: ${formatQuantity(shippedTonnes)} т`}
        hint="Три шага: машина приехала → взвесили пустую и отправили на погрузку → взвесили гружёную и распечатали накладную. Если у клиента долг или превышен лимит, машина ждёт на парковке, пока клиент не оплатит или руководство не разрешит."
      />

      {error && <p className="neg">{error}</p>}

      <section className="panel" style={{ marginBottom: 24 }}>
        <div className="panel-head">
          <h2>Очередь на парковке</h2>
          {queued.length > 0 && <span className="tab-count on">{queued.length}</span>}
          <span className="small" style={{ flexBasis: "100%" }}>
            По порядку приезда. Красная метка — у клиента долг или превышен лимит: машина ждёт оплату или разрешение руководства.
          </span>
        </div>
        {queued.length === 0 ? (
          <p className="small" style={{ padding: "16px 20px" }}>
            На парковке никого нет.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
          <table className="tight">
            <thead>
              <tr>
                <th>№</th>
                <th>Машина</th>
                <th>Клиент</th>
                <th>Товар</th>
                <th className="num">Грузить</th>
                <th>Ждёт с</th>
                <th>Оплата</th>
                {(canWeigh || canRelease || canArrive) && <th />}
              </tr>
            </thead>
            <tbody>
              {queued.map((w, index) => (
                <QueueRow key={w.id} weighing={w} place={index + 1} line={lineOf(w)} rights={{ canWeigh, canRelease, canArrive }} onChanged={load} />
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>

      <h2 style={{ margin: "8px 0 14px", display: "flex", alignItems: "center", gap: 10 }}>
        На погрузке {loading.length > 0 && <span className="tab-count on">{loading.length}</span>}
      </h2>
      {loading.length === 0 && <p className="small" style={{ marginBottom: 24 }}>Сейчас ни одна машина не грузится.</p>}
      <div className="grid3" style={{ marginBottom: 28 }}>
        {loading.map((w) => (
          <LoadingCard key={w.id} weighing={w} line={lineOf(w)} canWeigh={canWeigh} onChanged={load} />
        ))}
      </div>

      {(canArrive || canWeigh) && (
        <section className="card" style={{ marginBottom: 24 }}>
          <h2 style={{ marginBottom: 4 }}>Заказы — машина ещё не приехала</h2>
          <p className="small" style={{ marginBottom: 14 }}>
            {canArrive ? "Подтверждённые заказы. Машина заехала на территорию — нажмите «Машина приехала»." : "Подтверждённые заказы. Приезд машины отмечает охрана."}
          </p>
          {lines.length === 0 ? (
            <p className="small">Сейчас нет заказов, которые можно отгружать.</p>
          ) : (
            <table className="tight">
              <thead>
                <tr>
                  <th>Машина</th>
                  <th>Клиент и заказ</th>
                  <th>Товар</th>
                  <th className="num">Осталось отгрузить</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <WaitingRow key={line.orderItemId} line={line} onSite={onSiteByLine.get(line.orderItemId) ?? 0} canArrive={canArrive} onChanged={load} />
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <section className="card">
        <h2 style={{ marginBottom: 14 }}>Отгружено за сутки</h2>
        {finished.length === 0 ? (
          <p className="small">Пока никого.</p>
        ) : (
          <table className="tight">
            <thead>
              <tr>
                <th>Время</th>
                <th>Машина</th>
                <th>Клиент и товар</th>
                <th className="num">Пустая</th>
                <th className="num">Гружёная</th>
                <th className="num">Загружено</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {finished.map((w) => (
                <tr key={w.id}>
                  <td>{formatDateTime(w.grossAt ?? w.tareAt ?? w.arrivedAt)}</td>
                  <td>{w.vehicleNumber}</td>
                  <td style={{ whiteSpace: "normal" }}>
                    {w.order.client.name}
                    <div className="small">
                      <ProductLine weighing={w} /> · {w.order.orderNumber}
                    </div>
                  </td>
                  <td className="num">{tonnes(w.tareWeight)}</td>
                  <td className="num">{tonnes(w.grossWeight)}</td>
                  <td className="num">
                    <strong>{tonnes(w.netWeight)}</strong>
                  </td>
                  <td className="num">
                    {w.status === "CANCELLED" ? (
                      <span title={w.cancelReason ?? undefined}>
                        <StatusBadge tone="neutral">Убрана из очереди</StatusBadge>
                      </span>
                    ) : (
                      w.shipmentId && (
                        <Link href={`/shipments/${w.shipmentId}/print`} className="btn sm">
                          Накладная
                        </Link>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}

function ProductLine({ weighing }: { weighing: WeighingRecord }) {
  const packaging = weighing.order.packaging;
  return (
    <>
      {weighing.orderItem.product.name}
      {packaging && ` · ${PACKAGING_LABELS[packaging].toLowerCase()}`}
    </>
  );
}

/** Runs one action with a shared saving flag and an error line. */
function useAction(onDone: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  async function run(action: () => Promise<unknown>, fallback: string) {
    setError(null);
    setIsSaving(true);
    try {
      await action();
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : fallback);
    } finally {
      setIsSaving(false);
    }
  }
  return { error, isSaving, run };
}

/** An order line no truck has come for yet. */
function WaitingRow({ line, onSite, canArrive, onChanged }: { line: WeighingOrderLine; onSite: number; canArrive: boolean; onChanged: () => void }) {
  const { accessToken } = useAuth();
  const [vehicleNumber, setVehicleNumber] = useState("");
  const { error, isSaving, run } = useAction(() => {
    setVehicleNumber("");
    onChanged();
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    void run(() => api.arriveTruck(accessToken, { orderItemId: line.orderItemId, vehicleNumber: vehicleNumber.trim() || undefined }), "Не удалось поставить в очередь");
  }

  const formId = `arrive-${line.orderItemId}`;
  return (
    <tr>
      <td>
        {line.vehicleNumber || !canArrive ? (
          <strong>{line.vehicleNumber ?? "—"}</strong>
        ) : (
          <input form={formId} className="input" value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} required maxLength={64} placeholder="Гос. номер" style={{ width: 150 }} />
        )}
      </td>
      <td style={{ whiteSpace: "normal" }}>
        {line.clientName}
        <div className="small">
          {line.orderNumber} · склад «{line.warehouseName}»
        </div>
      </td>
      <td>
        {line.productName}
        <div className="small">{line.packaging ? PACKAGING_LABELS[line.packaging] : line.sku}</div>
      </td>
      <td className="num">
        <strong>{formatQuantity(line.remainingTonnes)} т</strong>
        <div className="small">
          из {formatQuantity(line.ordered)} {line.unit}
        </div>
      </td>
      <td className="num">
        {canArrive && (
          <form id={formId} onSubmit={submit}>
            <button type="submit" disabled={isSaving} className="btn">
              Машина приехала
            </button>
          </form>
        )}
        {onSite > 0 && <div className="small">уже на заводе: {onSite}</div>}
        {error && <div className="small neg" style={{ whiteSpace: "normal", marginTop: 6 }}>{error}</div>}
      </td>
    </tr>
  );
}

function PaymentBadge({ weighing }: { weighing: WeighingRecord }) {
  const check = weighing.payment;
  if (weighing.releasedAt) {
    return (
      <span title={weighing.releaseComment ?? undefined}>
        <StatusBadge tone="info">Разрешено руководством</StatusBadge>
      </span>
    );
  }
  if (!check || !check.blocked) return <StatusBadge tone="success">Можно грузить</StatusBadge>;
  if (check.blocked === "DEBT") return <StatusBadge tone="danger">Долг {formatMoney(check.debt)} — ждёт оплату</StatusBadge>;
  return (
    <StatusBadge tone="danger">
      Лимит {formatMoney(check.limit ?? 0)} превышен: {formatMoney(check.exposure ?? 0)}
    </StatusBadge>
  );
}

/** A truck on the parking lot. It never leaves on its own: it waits for its turn and — if the
 * client owes money or is over the limit — for the payment or management's permission. */
function QueueRow({
  weighing,
  place,
  line,
  rights,
  onChanged,
}: {
  weighing: WeighingRecord;
  place: number;
  line: WeighingOrderLine | undefined;
  rights: { canWeigh: boolean; canRelease: boolean; canArrive: boolean };
  onChanged: () => void;
}) {
  const { accessToken } = useAuth();
  const [tare, setTare] = useState("");
  const [mode, setMode] = useState<"weigh" | "release" | "remove">("weigh");
  const [text, setText] = useState("");
  const { error, isSaving, run } = useAction(() => {
    setMode("weigh");
    setText("");
    onChanged();
  });
  const blocked = Boolean(weighing.payment?.blocked) && !weighing.releasedAt;

  function weigh(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    void run(() => api.tareWeighing(accessToken, weighing.id, Number(tare)), "Не удалось записать вес");
  }

  function release(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    void run(() => api.releaseWeighing(accessToken, weighing.id, text.trim() || undefined), "Не удалось разрешить");
  }

  function remove(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    void run(() => api.cancelWeighing(accessToken, weighing.id, text), "Не удалось убрать из очереди");
  }

  return (
    <tr>
      <td>
        <strong>{place}</strong>
      </td>
      <td>
        <strong style={{ fontSize: 17 }}>{weighing.vehicleNumber}</strong>
      </td>
      <td style={{ whiteSpace: "normal" }}>
        {weighing.order.client.name}
        <div className="small">{weighing.order.orderNumber}</div>
      </td>
      <td>
        <ProductLine weighing={weighing} />
      </td>
      <td className="num">{line ? `${formatQuantity(line.remainingTonnes)} т` : "—"}</td>
      <td>{time(weighing.arrivedAt)}</td>
      <td>
        <PaymentBadge weighing={weighing} />
      </td>
      {(rights.canWeigh || rights.canRelease || rights.canArrive) && (
        <td>
          {mode === "release" && (
            <form onSubmit={release} style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Почему (необязательно)" autoFocus style={{ width: 190 }} />
              <button type="submit" disabled={isSaving} className="btn sm pri">
                Разрешить
              </button>
              <button type="button" onClick={() => setMode("weigh")} className="btn sm ghost">
                Назад
              </button>
            </form>
          )}
          {mode === "remove" && (
            <form onSubmit={remove} style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input className="input" value={text} onChange={(e) => setText(e.target.value)} required maxLength={500} placeholder="Что не так" autoFocus style={{ width: 170 }} />
              <button type="submit" disabled={isSaving} className="btn sm danger">
                Убрать
              </button>
              <button type="button" onClick={() => setMode("weigh")} className="btn sm ghost">
                Назад
              </button>
            </form>
          )}
          {mode === "weigh" && (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {rights.canWeigh && (
                <form onSubmit={weigh} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    className="input"
                    type="number"
                    min="0.001"
                    step="0.001"
                    value={tare}
                    onChange={(e) => setTare(e.target.value)}
                    required
                    disabled={blocked}
                    placeholder={blocked ? "—" : "Вес пустой, т"}
                    style={{ width: 130 }}
                  />
                  <button type="submit" disabled={isSaving || blocked} className="btn pri" title={blocked ? "Ждёт оплату или разрешение руководства" : undefined}>
                    На погрузку
                  </button>
                </form>
              )}
              {rights.canRelease && blocked && (
                <button type="button" onClick={() => setMode("release")} className="btn sm">
                  Разрешить погрузку
                </button>
              )}
              {rights.canArrive && (
                <button type="button" onClick={() => setMode("remove")} className="btn sm ghost" title="Машину отметили по ошибке">
                  Ошибка
                </button>
              )}
            </div>
          )}
          {error && <div className="small neg" style={{ whiteSpace: "normal", marginTop: 6 }}>{error}</div>}
        </td>
      )}
    </tr>
  );
}

/** One truck under loading: shows the first weight and takes the second one. */
function LoadingCard({
  weighing,
  line,
  canWeigh,
  onChanged,
}: {
  weighing: WeighingRecord;
  line: WeighingOrderLine | undefined;
  canWeigh: boolean;
  onChanged: () => void;
}) {
  const { accessToken } = useAuth();
  const router = useRouter();
  const [gross, setGross] = useState("");
  const { error, isSaving, run } = useAction(onChanged);

  const tare = Number(weighing.tareWeight ?? 0);
  const net = gross ? Number(gross) - tare : null;
  const over = net !== null && line !== undefined && net > line.remainingTonnes + 1e-9;

  function complete(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    // straight to the waybill: it is printed and handed to the driver
    void run(async () => {
      const done = await api.completeWeighing(accessToken, weighing.id, Number(gross));
      if (done.shipmentId) router.push(`/shipments/${done.shipmentId}/print`);
    }, "Не удалось оформить отгрузку");
  }


  const plan = line?.remainingTonnes ?? null;

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
        <strong className="plate">{weighing.vehicleNumber}</strong>
        <StatusBadge tone="info">Грузится</StatusBadge>
      </div>

      <div>
        <div style={{ fontWeight: 600 }}>{weighing.order.client.name}</div>
        <div className="small">
          <ProductLine weighing={weighing} /> · {weighing.order.orderNumber}
        </div>
      </div>

      <ol className="weigh-steps" aria-label="Шаги взвешивания">
        <li className="done">
          <b aria-hidden>✓</b>
          <span>
            Пустая машина
            <small>
              {tonnes(weighing.tareWeight)}
              {weighing.tareAt && ` · ${time(weighing.tareAt)}`}
            </small>
          </span>
        </li>
        <li className="done">
          <b aria-hidden>✓</b>
          <span>
            Погрузка
            <small>отправлена на погрузку</small>
          </span>
        </li>
        <li className="on">
          <b aria-hidden>3</b>
          <span>
            Гружёная машина
            <small>{gross ? `${formatQuantity(Number(gross))} т` : "взвесьте после погрузки"}</small>
          </span>
        </li>
      </ol>

      {canWeigh && (
        <form onSubmit={complete} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <label className="field">
            <span className="lbl">Вес гружёной машины, тонн</span>
            <input className="input big" type="number" min="0.001" step="0.001" value={gross} onChange={(e) => setGross(e.target.value)} required placeholder="0,000" inputMode="decimal" />
          </label>
          {net !== null && (
            <div className="weigh-result">
              <div>
                <span className="small">Нетто (цемент)</span>
                <strong className={net <= 0 ? "neg" : undefined}>{formatQuantity(net)} т</strong>
              </div>
              {plan !== null && (
                <div>
                  <span className="small">Осталось по заказу</span>
                  <strong>{formatQuantity(plan)} т</strong>
                </div>
              )}
              {plan !== null && net > 0 && (
                <div>
                  <span className="small">Разница</span>
                  <strong className={over ? "neg" : undefined}>
                    {net - plan > 0 ? "+" : ""}
                    {formatQuantity(Math.round((net - plan) * 1000) / 1000)} т
                  </strong>
                </div>
              )}
            </div>
          )}
          {net !== null && (net <= 0 || over) && (
            <p className="small neg">{net <= 0 ? "Гружёная машина должна весить больше пустой" : `Загружено ${formatQuantity(net)} т — это больше, чем осталось по заказу`}</p>
          )}
          <button type="submit" disabled={isSaving || net === null || net <= 0} className="btn pri">
            {isSaving ? "Оформление..." : "Отгрузить и распечатать накладную"}
          </button>
        </form>
      )}

      {error && <p className="neg" style={{ marginTop: 10 }}>{error}</p>}
    </div>
  );
}
