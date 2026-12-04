"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ApprovalRecord, type ApprovalType, type CreditPreview, type OrderRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { StatusBadge, type BadgeTone } from "@/components/status-badge";
import { ORDER_STATUS_LABELS } from "@/lib/order-status";
import { formatDateTime, formatMoney, formatQuantity, unitShort } from "@/lib/format";

const TYPE_LABELS: Record<ApprovalType, string> = {
  CREDIT_LIMIT_EXCEEDED: "Заказ сверх кредитного лимита",
  ORDER_EDIT: "Изменение подтверждённого заказа",
  ORDER_CANCEL: "Отмена подтверждённого заказа",
  BONUS_ADJUSTMENT: "Изменение бонуса",
  DEBT_ADJUSTMENT: "Корректировка задолженности",
  OTHER: "Другое",
};

const TYPE_TONES: Record<ApprovalType, BadgeTone> = {
  CREDIT_LIMIT_EXCEEDED: "danger",
  ORDER_EDIT: "info",
  ORDER_CANCEL: "warning",
  BONUS_ADJUSTMENT: "neutral",
  DEBT_ADJUSTMENT: "neutral",
  OTHER: "neutral",
};

const STATUS: Record<string, { tone: BadgeTone; label: string }> = {
  PENDING: { tone: "warning", label: "Ждёт решения" },
  APPROVED: { tone: "success", label: "Одобрено" },
  REJECTED: { tone: "danger", label: "Отклонено" },
};

type Tab = "to-approve" | "requested" | "all";
const TABS: { key: Tab; label: string }[] = [
  { key: "to-approve", label: "Ждут решения" },
  { key: "requested", label: "Мои запросы" },
  { key: "all", label: "Все" },
];

/** "3 ч назад", from a click/effect only — never computed in render from `new Date()`. */
function ago(iso: string, now: number) {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  return `${Math.round(hours / 24)} дн назад`;
}

/** Согласования as a working desk: the list on the left, the selected request with everything
 * needed to decide on the right, and approve / reject in one click — then on to the next one. */
export default function ApprovalsPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const canDecide = can("approvals.approve");

  const [tab, setTab] = useState<Tab>("to-approve");
  const [approvals, setApprovals] = useState<ApprovalRecord[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const reload = useCallback(
    (keepSelection?: string | null) => {
      if (!accessToken) return;
      api
        .listApprovals(accessToken, tab === "all" ? {} : { filter: tab })
        .then((list) => {
          setApprovals(list);
          setNow(Date.now());
          setSelectedId((current) => {
            const wanted = keepSelection === undefined ? current : keepSelection;
            return wanted && list.some((a) => a.id === wanted) ? wanted : (list[0]?.id ?? null);
          });
        })
        .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
    },
    [accessToken, tab],
  );

  useEffect(() => reload(), [reload]);

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const list = approvals ?? [];
  const selected = list.find((a) => a.id === selectedId) ?? null;

  return (
    <main>
      <AppHeader
        title="Согласования"
        subtitle={approvals && tab === "to-approve" ? `Ждут решения: ${list.length}` : undefined}
        hint="Слева — запросы, справа — всё, что нужно для решения. После решения сразу открывается следующий."
      />

      <div className="tabs" role="tablist" aria-label="Какие запросы показать" style={{ marginTop: 0 }}>
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" className="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {note && <p className="small" style={{ color: "var(--success)", marginBottom: 12 }}>{note}</p>}
      {listError && <p className="neg">{listError}</p>}

      {approvals && list.length === 0 ? (
        <section className="panel" style={{ padding: "48px 24px", textAlign: "center" }}>
          <p style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>{tab === "to-approve" ? "Всё решено — новых запросов нет" : "Запросов нет"}</p>
          <p className="small">
            {tab === "to-approve"
              ? "Когда заказ выйдет за кредитный лимит или менеджер попросит изменить или отменить подтверждённый заказ, поменять бонус или долг — запрос появится здесь."
              : "Здесь будут запросы: заказы сверх лимита, изменения и отмены заказов, бонусы и корректировки долга."}
          </p>
        </section>
      ) : (
      <div className="split-desk">
        <section className="panel desk-list" aria-label="Запросы">
          {list.map((a) => (
            <button key={a.id} type="button" className={`desk-item${a.id === selectedId ? " on" : ""}`} onClick={() => setSelectedId(a.id)}>
              <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <StatusBadge tone={TYPE_TONES[a.type]}>{TYPE_LABELS[a.type]}</StatusBadge>
                {a.status !== "PENDING" && <StatusBadge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</StatusBadge>}
              </span>
              <span className="desk-reason">{a.reason}</span>
              <span className="small">
                {a.requestedBy.fullName} · {now ? ago(a.createdAt, now) : formatDateTime(a.createdAt)}
              </span>
            </button>
          ))}
        </section>

        <section className="panel desk-detail" aria-label="Решение">
          {selected ? (
            <ApprovalDetail
              key={selected.id}
              approval={selected}
              canDecide={canDecide && selected.status === "PENDING"}
              onDecided={(message) => {
                setNote(message);
                // the next request in the line, so a queue is worked through without extra clicks
                const index = list.findIndex((a) => a.id === selected.id);
                const next = list[index + 1] ?? list[index - 1] ?? null;
                reload(tab === "to-approve" ? (next?.id ?? null) : selected.id);
              }}
            />
          ) : (
            <p className="small" style={{ padding: 24 }}>{approvals ? "Выберите запрос слева." : "Загрузка..."}</p>
          )}
        </section>
      </div>
      )}
    </main>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderTop: "1px solid var(--border)" }}>
      <span className="small">{label}</span>
      <span style={{ textAlign: "right" }}>{children}</span>
    </div>
  );
}

function ApprovalDetail({ approval, canDecide, onDecided }: { approval: ApprovalRecord; canDecide: boolean; onDecided: (message: string) => void }) {
  const { accessToken } = useAuth();
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [credit, setCredit] = useState<CreditPreview | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  useEffect(() => {
    if (!accessToken || approval.resource !== "Order") return;
    api
      .getOrder(accessToken, approval.resourceId)
      .then((o) => {
        setOrder(o);
        // where the client stands against the limit — what a limit decision is about
        return api.previewCredit(accessToken, { legalEntityId: o.legalEntityId, items: [] }).then(setCredit);
      })
      .catch(() => undefined);
  }, [accessToken, approval.resource, approval.resourceId]);

  async function decide(kind: "approve" | "reject") {
    if (!accessToken) return;
    setBusy(kind);
    setError(null);
    try {
      if (kind === "approve") await api.approveApproval(accessToken, approval.id, comment || undefined);
      else await api.rejectApproval(accessToken, approval.id, comment || undefined);
      onDecided(`${TYPE_LABELS[approval.type]}${order ? ` · ${order.orderNumber}` : ""}: ${kind === "approve" ? "одобрено" : "отклонено"}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить решение");
      setBusy(null);
    }
  }

  const total = order ? order.items.reduce((sum, i) => sum + Number(i.amount), 0) : 0;
  const f = credit?.finance ?? null;

  return (
    <div style={{ padding: 22, display: "grid", gap: 16 }}>
      <div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <StatusBadge tone={TYPE_TONES[approval.type]}>{TYPE_LABELS[approval.type]}</StatusBadge>
          <StatusBadge tone={STATUS[approval.status].tone}>{STATUS[approval.status].label}</StatusBadge>
        </div>
        <h2 style={{ fontSize: 20 }}>{approval.reason}</h2>
        <div className="small" style={{ marginTop: 4 }}>
          Запросил {approval.requestedBy.fullName} · {formatDateTime(approval.createdAt)}
        </div>
      </div>

      {order && (
        <div>
          <div className="lbl" style={{ marginBottom: 4 }}>Заказ</div>
          <Fact label="Номер">
            <Link href={`/orders/${order.id}`}>{order.orderNumber}</Link> · {ORDER_STATUS_LABELS[order.status]}
          </Fact>
          <Fact label="Клиент">
            <Link href={`/clients/${order.client.id}`}>{order.client.name}</Link>
            <div className="small">{order.legalEntity.name}</div>
          </Fact>
          <Fact label="Товар">
            {order.items.map((i) => (
              <div key={i.id}>
                {i.product.name}: {formatQuantity(Number(i.quantity))} {unitShort(i.unit)} × {formatMoney(Number(i.price))}
              </div>
            ))}
          </Fact>
          <Fact label="Сумма заказа">
            <strong>{formatMoney(total)}</strong>
          </Fact>
          <Fact label="Менеджер">{order.assignedManager.fullName}</Fact>
        </div>
      )}

      {f && (
        <div>
          <div className="lbl" style={{ marginBottom: 4 }}>Расчёты клиента сейчас</div>
          <Fact label="Долг">{f.debt > 0 ? <span className="neg">{formatMoney(f.debt)}</span> : f.debt < 0 ? `предоплата ${formatMoney(-f.debt)}` : "нет"}</Fact>
          <Fact label="В подтверждённых заказах, ещё не отгружено">{formatMoney(f.reserved)}</Fact>
          <Fact label="Кредитный лимит">{f.limit !== null ? formatMoney(f.limit) : "не задан"}</Fact>
          {f.limit !== null && (
            <Fact label="Свободно по лимиту">
              <strong className={f.available !== null && f.available < 0 ? "neg" : undefined}>{formatMoney(f.available ?? 0)}</strong>
            </Fact>
          )}
          {f.limit !== null && approval.type === "CREDIT_LIMIT_EXCEEDED" && order?.status === "PENDING_APPROVAL" && (
            <Fact label="Если одобрить — сверх лимита">
              <strong className="neg">{formatMoney(Math.max(total - (f.available ?? 0), 0))}</strong>
            </Fact>
          )}
        </div>
      )}

      {approval.status !== "PENDING" && (
        <div className="small">
          {STATUS[approval.status].label} · {approval.approver?.fullName ?? "—"}
          {approval.decidedAt ? ` · ${formatDateTime(approval.decidedAt)}` : ""}
          {approval.decisionComment ? ` · «${approval.decisionComment}»` : ""}
        </div>
      )}

      {canDecide && (
        <div style={{ display: "grid", gap: 10, paddingTop: 6, borderTop: "1px solid var(--border-strong)" }}>
          <label className="field">
            <span className="lbl">Комментарий к решению (необязательно)</span>
            <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} placeholder="Например: до конца недели оплатит" />
          </label>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="btn pri" style={{ flex: 1, background: "var(--success)", borderColor: "var(--success)" }} disabled={busy !== null} onClick={() => decide("approve")}>
              <Check size={18} aria-hidden /> {busy === "approve" ? "..." : "Одобрить"}
            </button>
            <button type="button" className="btn danger" style={{ flex: 1 }} disabled={busy !== null} onClick={() => decide("reject")}>
              <X size={18} aria-hidden /> {busy === "reject" ? "..." : "Отклонить"}
            </button>
          </div>
          {error && <p className="neg">{error}</p>}
        </div>
      )}
    </div>
  );
}
