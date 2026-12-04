"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type DebtListEntry } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { PaymentDialog } from "@/components/client-actions";
import { ExportButton } from "@/components/export-button";
import { StatusBadge } from "@/components/status-badge";
import { formatCompact, formatMoney, plural } from "@/lib/format";

export default function DebtsPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();

  const [debts, setDebts] = useState<DebtListEntry[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [showPrepaid, setShowPrepaid] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  function reload() {
    if (!accessToken) return;
    api
      .listDebts(accessToken, { onlyOverdue })
      .then(setDebts)
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }

  useEffect(reload, [accessToken, onlyOverdue]);

  // the payment dialog opens right here; null client — pick one in the dialog
  const [paying, setPaying] = useState<{ client: { id: string; name: string } | null } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const rows = debts.filter((d) => Number(d.totalDebt) !== 0);
  const owing = rows.filter((d) => Number(d.totalDebt) > 0);
  const owe = owing.reduce((sum, d) => sum + Number(d.totalDebt), 0);
  const overdueRows = rows.filter((d) => Number(d.overdueDebt) > 0);
  const overdue = overdueRows.reduce((sum, d) => sum + Number(d.overdueDebt), 0);
  const avgDays = overdueRows.length > 0 ? Math.round(overdueRows.reduce((sum, d) => sum + d.daysOverdue, 0) / overdueRows.length) : 0;
  const prepaid = rows.filter((d) => Number(d.totalDebt) < 0).reduce((sum, d) => sum - Number(d.totalDebt), 0);
  const canPay = can("finance.payment.create");
  // debtors first by how late and how much; prepayments are a separate list, not «должники»
  const shown = showPrepaid
    ? rows.filter((d) => Number(d.totalDebt) < 0).sort((a, b) => Number(a.totalDebt) - Number(b.totalDebt))
    : owing.sort((a, b) => Number(b.overdueDebt) - Number(a.overdueDebt) || b.daysOverdue - a.daysOverdue || Number(b.totalDebt) - Number(a.totalDebt));

  return (
    <main>
      <AppHeader
        title="Долги и оплаты"
        hint="Кто сколько должен. Оплату можно внести прямо из строки — после оплаты долг пересчитается сам."
        actions={
          <>
            <ExportButton type="debts" filters={{ onlyOverdue }} requires={["finance.debt.view"]} />
            {canPay && (
              <button type="button" className="btn dark" onClick={() => setPaying({ client: null })}>
                Внести оплату
              </button>
            )}
          </>
        }
      />

      <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        <div className="card">
          <div className="kpi-label">Клиенты должны нам</div>
          <div className="kpi-value">{formatCompact(owe)}</div>
          <div className="small">{plural(owing.length, ["юрлицо", "юрлица", "юрлиц"])}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Из них просрочено</div>
          <div className="kpi-value" style={overdue > 0 ? { color: "var(--danger)" } : undefined}>
            {overdue > 0 ? formatCompact(overdue) : "0"}
          </div>
          <div className="small">{overdueRows.length > 0 ? `${plural(overdueRows.length, ["юрлицо", "юрлица", "юрлиц"])} · в среднем ${avgDays} дн.` : "просрочек нет"}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Предоплаты клиентов у нас</div>
          <div className="kpi-value">{formatCompact(prepaid)}</div>
          <div className="small">спишутся при отгрузке</div>
        </div>
      </div>

      <div className="toolbar">
        <button
          type="button"
          className="chip"
          aria-pressed={!onlyOverdue && !showPrepaid}
          onClick={() => {
            setOnlyOverdue(false);
            setShowPrepaid(false);
          }}
        >
          Все должники
        </button>
        <button
          type="button"
          className="chip"
          aria-pressed={onlyOverdue && !showPrepaid}
          onClick={() => {
            setOnlyOverdue(true);
            setShowPrepaid(false);
          }}
        >
          Только просроченные
        </button>
        <button
          type="button"
          className="chip"
          aria-pressed={showPrepaid}
          onClick={() => {
            setOnlyOverdue(false);
            setShowPrepaid(true);
          }}
        >
          Предоплаты
        </button>
      </div>

      {listError && <p className="neg">{listError}</p>}

      <section className="panel">
        <div style={{ overflowX: "auto" }}>
          <table className="tight">
            <thead>
              <tr>
                <th>Клиент</th>
                <th>Юрлицо</th>
                <th className="num">{showPrepaid ? "Предоплата" : "Долг"}</th>
                <th className="num">Просрочено</th>
                <th>Просрочка</th>
                {canPay && <th />}
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => {
                const total = Number(d.totalDebt);
                const late = Number(d.overdueDebt);
                return (
                  <tr key={d.legalEntityId}>
                    <td>
                      <Link href={`/clients/${d.legalEntity.client.id}`}>{d.legalEntity.client.name}</Link>
                    </td>
                    <td className="muted">{d.legalEntity.name}</td>
                    <td className="num" style={{ fontWeight: 600, color: total < 0 ? "var(--success)" : undefined }}>
                      {formatMoney(Math.abs(total))}
                    </td>
                    <td className="num">{late > 0 ? <span className="neg">{formatMoney(late)}</span> : "—"}</td>
                    <td>
                      {d.daysOverdue > 0 ? (
                        <StatusBadge tone={d.daysOverdue > 30 ? "danger" : "warning"}>{plural(d.daysOverdue, ["день", "дня", "дней"])}</StatusBadge>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    {canPay && (
                      <td className="num">
                        {total > 0 && (
                          <button type="button" className="btn sm" onClick={() => setPaying({ client: { id: d.legalEntity.client.id, name: d.legalEntity.client.name } })}>
                            Внести оплату
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={canPay ? 6 : 5} className="small">
                    {showPrepaid ? "Предоплат нет" : onlyOverdue ? "Просрочек нет" : "Задолженности нет"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > 0 && (
          <div className="panel-foot">
            <strong>
              Итого: {formatMoney(owe)}
              {overdue > 0 && <span className="neg"> · просрочено {formatMoney(overdue)}</span>}
            </strong>
          </div>
        )}
      </section>
      {note && <p className="small" style={{ color: "var(--success)", marginTop: 12 }}>{note}</p>}
      {paying && (
        <PaymentDialog
          client={paying.client}
          onClose={() => setPaying(null)}
          onDone={(message) => {
            setPaying(null);
            setNote(message);
            reload();
          }}
        />
      )}
    </main>
  );
}
