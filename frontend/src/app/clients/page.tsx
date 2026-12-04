"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Upload } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type ClientOverview, type ClientOverviewRow, type ClientState, type Region, CLIENT_TYPE_LABELS, type ClientType } from "@/lib/api-client";
import { formatBonus } from "@/lib/bonus-labels";
import { AppHeader } from "@/components/app-header";
import { ExportButton } from "@/components/export-button";
import { StatusBadge, type BadgeTone } from "@/components/status-badge";
import { formatCompact, formatMoney, formatQuantity, plural, formatPhone } from "@/lib/format";
import { ColumnFilterHeader, isFilterActive, type ColumnFilterSpec, type ColumnFilterValue } from "@/components/column-filter";
import { ClientActionDialog, useClientActions, type ClientAction } from "@/components/client-actions";

const PAGE_SIZE = 50;

const INACTIVE_LABELS: Record<string, string> = {
  TEMPORARILY_INACTIVE: "Временно не работает",
  BLOCKED: "Заблокирован",
  ARCHIVED: "В архиве",
};

const debtWithoutLimit = (row: ClientOverviewRow) =>
  (row.state === "ok" || row.state === "idle") && row.creditLimit === null && (row.debt ?? 0) > 0;

function stateBadge(row: ClientOverviewRow): {
  tone: BadgeTone;
  label: string;
} {
  // a dealer's customer never orders from us directly — "no orders" would be misleading
  if (row.dealer && row.state === "idle") return { tone: "neutral", label: "Через дилера" };
  // no limit means any debt stops the truck at the scale — that is not «всё в порядке»
  if (debtWithoutLimit(row)) return { tone: "danger", label: "Долг без лимита" };
  const byState: Record<ClientState, { tone: BadgeTone; label: string }> = {
    limit_exceeded: { tone: "danger", label: "Лимит превышен" },
    overdue: { tone: "warning", label: "Есть просрочка" },
    idle: {
      tone: "neutral",
      label: row.daysSinceLastOrder === null ? "Заказов ещё не было" : `Нет заказов ${row.daysSinceLastOrder} дн.`,
    },
    ok: { tone: "success", label: "Всё в порядке" },
    inactive: {
      tone: "neutral",
      label: INACTIVE_LABELS[row.status] ?? row.status,
    },
  };
  return byState[row.state];
}

/** Page numbers with gaps: 1 … 4 5 6 … 26. */
function pageList(current: number, count: number): (number | "gap")[] {
  const wanted = new Set([1, count, current - 1, current, current + 1].filter((p) => p >= 1 && p <= count));
  const pages = [...wanted].sort((a, b) => a - b);
  return pages.flatMap((page, index) => (index > 0 && page - pages[index - 1] > 1 ? ["gap" as const, page] : [page]));
}

type ColKey = "name" | "phone" | "type" | "dealer" | "region" | "manager" | "entities" | "bought" | "paid" | "debt" | "overdue" | "limit" | "bonus" | "state";
type Filters = Partial<Record<ColKey, ColumnFilterValue>>;

/** Only active clients until the user asks for more. */
const DEFAULT_FILTERS: Filters = { state: { choice: "active" } };

/** Share of the credit limit in use (debt / limit), or null without a limit. */
const limitUse = (r: ClientOverviewRow) => (r.creditLimit && r.creditLimit > 0 ? Math.max(r.debt ?? 0, 0) / r.creditLimit : null);

/** The text a "values" column filters and sorts by. */
function textOf(r: ClientOverviewRow, key: ColKey): string {
  switch (key) {
    case "name":
      return r.name;
    case "phone":
      return r.phone ?? "Не указан";
    case "type":
      return r.clientType ? CLIENT_TYPE_LABELS[r.clientType] : "Не указан";
    case "dealer":
      return r.dealer ? r.dealer.name : r.dealerClientCount > 0 ? "Сам дилер" : "Напрямую";
    case "region":
      return r.region.name;
    case "manager":
      return r.assignedManager.fullName;
    case "entities":
      return String(r.legalEntityCount);
    case "state":
      return stateBadge(r).label;
    default:
      return "";
  }
}

function numberOf(r: ClientOverviewRow, key: ColKey): number {
  switch (key) {
    case "bought":
      return r.bought ?? 0;
    case "paid":
      return r.paid ?? 0;
    case "debt":
      return r.debt ?? 0;
    case "overdue":
      return r.overdue ?? 0;
    case "limit":
      return limitUse(r) ?? -1;
    case "entities":
      return r.legalEntityCount;
    case "bonus":
      return (r.bonuses ?? []).reduce((sum, b) => sum + b.balance, 0);
    default:
      return 0;
  }
}

const NUMERIC: ColKey[] = ["entities", "bought", "paid", "debt", "overdue", "limit", "bonus"];

const CHOICES: Partial<Record<ColKey, { value: string; label: string; test: (r: ClientOverviewRow) => boolean }[]>> = {
  debt: [
    { value: "owes", label: "Должен", test: (r) => (r.debt ?? 0) > 0 },
    { value: "prepaid", label: "Предоплата", test: (r) => (r.debt ?? 0) < 0 },
    {
      value: "settled",
      label: "Расчёты закрыты",
      test: (r) => (r.debt ?? 0) === 0,
    },
  ],
  overdue: [
    {
      value: "yes",
      label: "Есть просрочка",
      test: (r) => (r.overdue ?? 0) > 0,
    },
    {
      value: "no",
      label: "Без просрочки",
      test: (r) => !((r.overdue ?? 0) > 0),
    },
  ],
  limit: [
    { value: "set", label: "Есть лимит", test: (r) => r.creditLimit !== null },
    { value: "none", label: "Без лимита", test: (r) => r.creditLimit === null },
    {
      value: "near",
      label: "Использовано 80% и больше",
      test: (r) => (limitUse(r) ?? 0) >= 0.8,
    },
    {
      value: "over",
      label: "Лимит превышен",
      test: (r) => (limitUse(r) ?? 0) > 1,
    },
  ],
  bonus: [
    {
      value: "yes",
      label: "Есть бонус",
      test: (r) => (r.bonuses ?? []).length > 0,
    },
    {
      value: "no",
      label: "Нет бонуса",
      test: (r) => (r.bonuses ?? []).length === 0,
    },
  ],
  state: [
    { value: "active", label: "Активные", test: (r) => r.status === "ACTIVE" },
    { value: "ok", label: "Всё в порядке", test: (r) => r.state === "ok" && !debtWithoutLimit(r) },
    {
      value: "overdue",
      label: "Есть просрочка",
      test: (r) => r.state === "overdue",
    },
    {
      value: "limit_exceeded",
      label: "Лимит превышен",
      test: (r) => r.state === "limit_exceeded",
    },
    {
      value: "idle",
      label: "Давно не заказывали",
      test: (r) => r.state === "idle",
    },
    {
      value: "inactive",
      label: "Неактивные",
      test: (r) => r.state === "inactive",
    },
  ],
};

const num = (text: string | undefined) => {
  if (!text || text.trim() === "") return null;
  const n = Number(text.replace(/\s/g, "").replace(",", "."));
  return Number.isNaN(n) ? null : n;
};

function passes(r: ClientOverviewRow, key: ColKey, f: ColumnFilterValue): boolean {
  if (f.values && f.values.length) return f.values.includes(textOf(r, key));
  if (f.choice) return CHOICES[key]?.find((c) => c.value === f.choice)?.test(r) ?? true;
  const min = num(f.min);
  const max = num(f.max);
  const v = numberOf(r, key);
  return (min === null || v >= min) && (max === null || v <= max);
}

/** Rows passing every column's filter except `skip` — what that column's own list offers. */
function applyFilters(rows: ClientOverviewRow[], filters: Filters, skip?: ColKey): ClientOverviewRow[] {
  const entries = (Object.entries(filters) as [ColKey, ColumnFilterValue][]).filter(([k]) => k !== skip);
  return rows.filter((r) => entries.every(([k, f]) => passes(r, k, f)));
}

function sortRows(rows: ClientOverviewRow[], sort: { key: ColKey; dir: 1 | -1 }): ClientOverviewRow[] {
  const numeric = NUMERIC.includes(sort.key);
  return [...rows].sort((a, b) => sort.dir * (numeric ? numberOf(a, sort.key) - numberOf(b, sort.key) : textOf(a, sort.key).localeCompare(textOf(b, sort.key), "ru")));
}

/** Each dealer's customers right under the dealer (when the dealer is in the list too), so the
 * list reads as a tree; everyone else keeps the sort order. */
function groupUnderDealers(rows: ClientOverviewRow[]): { row: ClientOverviewRow; nested: boolean }[] {
  const present = new Set(rows.map((r) => r.id));
  const byDealer = new Map<string, ClientOverviewRow[]>();
  for (const r of rows) if (r.dealer && present.has(r.dealer.id)) byDealer.set(r.dealer.id, [...(byDealer.get(r.dealer.id) ?? []), r]);
  const out: { row: ClientOverviewRow; nested: boolean }[] = [];
  for (const r of rows) {
    if (r.dealer && present.has(r.dealer.id)) continue;
    out.push({ row: r, nested: false });
    for (const child of byDealer.get(r.id) ?? []) out.push({ row: child, nested: true });
  }
  return out;
}

/** What a header's dropdown offers for `key`, counted over the rows the other filters leave. */
function specFor(key: ColKey, rows: ClientOverviewRow[]): ColumnFilterSpec {
  if (CHOICES[key])
    return {
      kind: "choice",
      options: CHOICES[key]!.map(({ value, label }) => ({ value, label })),
    };
  if (key === "bought" || key === "paid") return { kind: "range" };
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(textOf(r, key), (counts.get(textOf(r, key)) ?? 0) + 1);
  return {
    kind: "values",
    options: [...counts.entries()]
      .sort((a, b) => (key === "entities" ? Number(a[0]) - Number(b[0]) : a[0].localeCompare(b[0], "ru")))
      .map(([value, count]) => ({ value, label: value, count })),
  };
}

export default function ClientsPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();

  const [overview, setOverview] = useState<ClientOverview | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  // a quick action opened from a row's "⋯"
  const [rowAction, setRowAction] = useState<{ action: ClientAction; client: { id: string; name: string } } | null>(null);
  const [actionNote, setActionNote] = useState<string | null>(null);
  const quickActions = useClientActions();
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [sort, setSort] = useState<{ key: ColKey; dir: 1 | -1 }>({
    key: "name",
    dir: 1,
  });

  const [regions, setRegions] = useState<Region[]>([]);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [newRegionId, setNewRegionId] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newType, setNewType] = useState<ClientType | "">("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    // the whole list: every column filters and sorts right here, without a round trip
    api
      .getClientsOverview(accessToken, { pageSize: "all" })
      .then((next) => {
        setOverview(next);
        setListError(null);
      })
      .catch((err) => setListError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  useEffect(load, [load]);

  useEffect(() => {
    if (!accessToken) return;
    api
      .listRegions(accessToken)
      .then(setRegions)
      .catch(() => undefined);
  }, [accessToken]);

  /** Any filter change goes back to the first page — page 3 of the old list means nothing. */
  function setFilter(key: ColKey, value: ColumnFilterValue | undefined) {
    setFilters((current) => {
      const next = { ...current };
      if (value && isFilterActive(value)) next[key] = value;
      else delete next[key];
      return next;
    });
    setPage(1);
  }

  /** The quick chips over the table switch one ready answer of a column on and off. */
  function toggleChoice(key: ColKey, choice: string) {
    setFilter(key, filters[key]?.choice === choice ? undefined : { choice });
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setCreateError(null);
    setIsSubmitting(true);
    try {
      const created = await api.createClient(accessToken, {
        name: newName,
        regionId: newRegionId,
        phone: newPhone || undefined,
        clientType: newType || undefined,
      });
      router.push(`/clients/${created.id}`);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Не удалось создать клиента");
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

  const seesDebt = can("finance.debt.view");
  const seesSales = can("orders.view");
  const seesBonuses = can("bonuses.view");
  const all = overview?.items ?? [];
  const rows = sortRows(applyFilters(all, filters), sort);
  const tree = groupUnderDealers(rows);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const shown = tree.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const totals = {
    bought: rows.reduce((sum, r) => sum + (r.bought ?? 0), 0),
    tonnes: rows.reduce((sum, r) => sum + (r.boughtTonnes ?? 0), 0),
    paid: rows.reduce((sum, r) => sum + (r.paid ?? 0), 0),
    owe: rows.reduce((sum, r) => sum + Math.max(r.debt ?? 0, 0), 0),
    prepaid: rows.reduce((sum, r) => sum + Math.max(-(r.debt ?? 0), 0), 0),
    overdue: rows.reduce((sum, r) => sum + (r.overdue ?? 0), 0),
    limit: rows.reduce((sum, r) => sum + (r.creditLimit ?? 0), 0),
  };
  const changed = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);
  const columns: { key: ColKey; label: string; show: boolean }[] = [
    // what is checked first — the money and the state — right after the name; contacts and reference fields after
    { key: "name", label: "Клиент", show: true },
    { key: "debt", label: "Долг", show: seesDebt },
    { key: "overdue", label: "Просрочка", show: seesDebt },
    { key: "limit", label: "Кредитный лимит", show: seesDebt },
    { key: "state", label: "Состояние", show: true },
    { key: "bought", label: "Куплено", show: seesSales },
    { key: "paid", label: "Оплачено", show: seesDebt },
    { key: "phone", label: "Телефон", show: true },
    { key: "type", label: "Тип", show: true },
    { key: "dealer", label: "Дилер", show: true },
    { key: "region", label: "Регион", show: true },
    { key: "manager", label: "Менеджер", show: true },
    { key: "entities", label: "Юрлиц", show: true },
    { key: "bonus", label: "Бонус", show: seesBonuses },
  ];
  const visibleColumns = columns.filter((c) => c.show);

  return (
    <main>
      <AppHeader
        title="Клиенты"
        subtitle={
          overview
            ? `${plural(rows.length, ["клиент", "клиента", "клиентов"])}${changed ? ` из ${all.length}` : ""} · ${plural(
                rows.reduce((sum, r) => sum + r.legalEntityCount, 0),
                ["юрлицо", "юрлица", "юрлиц"],
              )} · ${plural(
                rows.reduce((sum, r) => sum + r.outletCount, 0),
                ["торговая точка", "торговые точки", "торговых точек"],
              )}`
            : undefined
        }
        hint="Дилеры и их клиенты, РБУ, заводы ЖБИ и стройобъекты. Нажмите на клиента — откроется карточка: заказы, долги, оплаты. Название колонки — фильтр и сортировка."
        actions={
          <>
            {can("clients.create") && (
              <Link href="/import-export" className="btn">
                <Upload size={18} aria-hidden />
                Импорт из Excel
              </Link>
            )}
            <ExportButton type="clients" filters={{}} requires={["clients.export", "clients.view"]} />
            {can("clients.create") && (
              <button type="button" className="btn dark" onClick={() => setShowCreateForm((v) => !v)}>
                <Plus size={18} strokeWidth={2.2} aria-hidden />
                Добавить клиента
              </button>
            )}
          </>
        }
      />

      <div className="toolbar" role="group" aria-label="Быстрый фильтр">
        <button type="button" className="chip" aria-pressed={filters.state?.choice === "active"} onClick={() => toggleChoice("state", "active")}>
          Активные
        </button>
        {seesDebt && (
          <>
            <button type="button" className="chip" aria-pressed={filters.debt?.choice === "owes"} onClick={() => toggleChoice("debt", "owes")}>
              Есть долг
            </button>
            <button type="button" className="chip" aria-pressed={filters.overdue?.choice === "yes"} onClick={() => toggleChoice("overdue", "yes")}>
              Есть просрочка
            </button>
            <button type="button" className="chip" aria-pressed={filters.limit?.choice === "near"} onClick={() => toggleChoice("limit", "near")}>
              Лимит почти исчерпан
            </button>
          </>
        )}
        {changed && (
          <button
            type="button"
            className="btn ghost"
            style={{ color: "var(--accent-ink)" }}
            onClick={() => {
              setFilters(DEFAULT_FILTERS);
              setPage(1);
            }}
          >
            Сбросить фильтры
          </button>
        )}
      </div>

      {showCreateForm && (
        <form
          onSubmit={handleCreate}
          className="card"
          style={{
            display: "flex",
            gap: 14,
            alignItems: "flex-end",
            flexWrap: "wrap",
            marginBottom: 18,
          }}
        >
          <label className="field" style={{ flex: "1 1 240px" }}>
            <span className="lbl">Название</span>
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} required />
          </label>
          <label className="field" style={{ flex: "0 1 220px" }}>
            <span className="lbl">Регион</span>
            <select className="input" value={newRegionId} onChange={(e) => setNewRegionId(e.target.value)} required>
              <option value="" disabled>
                Выберите регион
              </option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ flex: "0 1 210px" }}>
            <span className="lbl">Тип клиента</span>
            <select className="input" value={newType} onChange={(e) => setNewType(e.target.value as ClientType | "")}>
              <option value="">Не указан</option>
              {(Object.keys(CLIENT_TYPE_LABELS) as ClientType[]).map((t) => (
                <option key={t} value={t}>
                  {CLIENT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ flex: "0 1 200px" }}>
            <span className="lbl">Телефон (необязательно)</span>
            <input className="input" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
          </label>
          <button type="submit" className="btn pri" disabled={isSubmitting}>
            {isSubmitting ? "Создаём..." : "Создать"}
          </button>
          {createError && (
            <p className="neg" style={{ width: "100%" }}>
              {createError}
            </p>
          )}
        </form>
      )}

      {listError && <p className="neg">{listError}</p>}
      {actionNote && <p className="small" style={{ color: "var(--success)", marginBottom: 10 }}>{actionNote}</p>}
      <ClientActionDialog
        action={rowAction?.action ?? null}
        client={rowAction?.client ?? null}
        onClose={() => setRowAction(null)}
        onDone={(message) => {
          setRowAction(null);
          setActionNote(message);
          load();
        }}
      />

      <section className="panel" aria-label="Список клиентов">
        <div style={{ overflowX: "auto" }}>
          <table className="tight mobile-cards sticky-first">
            <thead>
              <tr>
                {visibleColumns.map((c) => (
                  <ColumnFilterHeader
                    key={c.key}
                    label={c.label}
                    numeric={NUMERIC.includes(c.key)}
                    spec={specFor(c.key, applyFilters(all, filters, c.key))}
                    value={filters[c.key]}
                    onChange={(v) => setFilter(c.key, v)}
                    sortDir={sort.key === c.key ? sort.dir : null}
                    onSort={(dir) => setSort({ key: c.key, dir })}
                  />
                ))}
                {quickActions.length > 0 && <th className="row-actions" aria-label="Действия" />}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ row, nested }) => {
                const badge = stateBadge(row);
                const debt = row.debt;
                return (
                  <tr key={row.id} className="click" onClick={() => router.push(`/clients/${row.id}`)}>
                    <td data-label="Клиент" style={nested ? { paddingLeft: 30 } : undefined}>
                      {nested && (
                        <span className="small" aria-hidden style={{ marginLeft: -16, marginRight: 4 }}>
                          └
                        </span>
                      )}
                      {/* a real link too, so the row works from the keyboard and "open in new tab" */}
                      <Link href={`/clients/${row.id}`} className="row-link" onClick={(e) => e.stopPropagation()}>
                        {row.name}
                      </Link>
                      <div className="small">
                        {row.inns.length ? `ИНН ${row.inns.join(", ")}` : "юрлиц нет"}
                        {row.dealerClientCount > 0 && ` · ${plural(row.dealerClientCount, ["клиент", "клиента", "клиентов"])} у дилера`}
                      </div>
                    </td>
                    {seesDebt && (
                      <td data-label="Долг" className="num">
                        {debt === null ? (
                          "—"
                        ) : debt > 0 ? (
                          <strong className="neg">{formatMoney(debt)}</strong>
                        ) : debt < 0 ? (
                          <span style={{ color: "var(--success)" }}>
                            предоплата
                            <div>{formatMoney(-debt)}</div>
                          </span>
                        ) : (
                          <span className="small">0</span>
                        )}
                      </td>
                    )}
                    {seesDebt && <td data-label="Просрочка" className={row.overdue ? "num neg" : "num"}>{row.overdue ? formatMoney(row.overdue) : "—"}</td>}
                    {seesDebt && (
                      <td data-label="Кредитный лимит" className="num">
                        <LimitCell row={row} />
                      </td>
                    )}
                    <td data-label="Состояние">
                      <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    </td>
                    {seesSales && (
                      <td data-label="Куплено" className="num">
                        {row.bought ? (
                          <>
                            {formatMoney(row.bought)}
                            <div className="small">{formatQuantity(row.boughtTonnes ?? 0)} т</div>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                    {seesDebt && <td data-label="Оплачено" className="num">{row.paid ? formatMoney(row.paid) : "—"}</td>}
                    <td data-label="Телефон">
                      {row.phone ? (
                        <a href={`tel:${formatPhone(row.phone).replace(/[^\d+]/g, "")}`} onClick={(e) => e.stopPropagation()}>
                          {formatPhone(row.phone)}
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="Тип">{row.clientType ? CLIENT_TYPE_LABELS[row.clientType] : "—"}</td>
                    <td data-label="Дилер">
                      {row.dealer ? (
                        <Link href={`/clients/${row.dealer.id}`} onClick={(e) => e.stopPropagation()}>
                          {row.dealer.name}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="Регион">{row.region.name}</td>
                    <td data-label="Менеджер">{row.assignedManager.fullName}</td>
                    <td data-label="Юрлиц" className="num">{row.legalEntityCount}</td>
                    {seesBonuses && (
                      <td data-label="Бонус" className="num">
                        {row.bonuses && row.bonuses.length > 0
                          ? row.bonuses.map((b) => (
                              <div key={b.unit}>
                                {formatBonus(b.balance, b.unit)}
                              </div>
                            ))
                          : "—"}
                      </td>
                    )}
                    {quickActions.length > 0 && (
                      <td data-label="" className="num row-actions" onClick={(e) => e.stopPropagation()}>
                        <RowActions
                          actions={quickActions}
                          onPick={(action) => {
                            setActionNote(null);
                            if (action === "order") router.push(`/orders/new?clientId=${row.id}`);
                            else setRowAction({ action, client: { id: row.id, name: row.name } });
                          }}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
              {overview && shown.length === 0 && (
                <tr>
                  <td colSpan={visibleColumns.length + (quickActions.length > 0 ? 1 : 0)} className="small">
                    {all.length === 0 ? "Клиентов пока нет — добавьте первого или загрузите список из Excel." : "Под выбранные фильтры никто не подходит."}
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (seesSales || seesDebt) && (
              <tfoot>
                <tr>
                  <td>
                    <strong>Итого по {plural(rows.length, ["клиенту", "клиентам", "клиентам"])}</strong>
                  </td>
                  {seesDebt && (
                    <td className="num">
                      <strong className={totals.owe ? "neg" : undefined}>{formatMoney(totals.owe)}</strong>
                      {totals.prepaid > 0 && (
                        <div className="small" style={{ color: "var(--success)" }}>
                          предоплаты {formatMoney(totals.prepaid)}
                        </div>
                      )}
                    </td>
                  )}
                  {seesDebt && (
                    <td className="num">
                      <strong className={totals.overdue ? "neg" : undefined}>{totals.overdue ? formatMoney(totals.overdue) : "—"}</strong>
                    </td>
                  )}
                  {seesDebt && <td className="num">{totals.limit ? <strong>{formatMoney(totals.limit)}</strong> : "—"}</td>}
                  <td />
                  {seesSales && (
                    <td className="num">
                      <strong>{formatMoney(totals.bought)}</strong>
                      <div className="small">{formatQuantity(totals.tonnes)} т</div>
                    </td>
                  )}
                  {seesDebt && (
                    <td className="num">
                      <strong>{formatMoney(totals.paid)}</strong>
                    </td>
                  )}
                  <td colSpan={6} />
                  {seesBonuses && <td />}
                  {quickActions.length > 0 && <td />}
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {rows.length > 0 && (
          <div className="panel-foot">
            <strong>
              {plural(rows.length, ["клиент", "клиента", "клиентов"])}
              {changed ? ` из ${all.length}` : ""}
            </strong>
            <span className="app-spacer" />
            {rows.length > PAGE_SIZE && (
              <>
                <span className="small">
                  Показано {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, rows.length)} из {rows.length}
                </span>
                <nav aria-label="Страницы" style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <button type="button" className="btn sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} aria-label="Предыдущая страница">
                    ‹ Назад
                  </button>
                  {pageList(currentPage, pageCount).map((entry, index) =>
                    entry === "gap" ? (
                      <span key={`gap-${index}`}>…</span>
                    ) : (
                      <button
                        key={entry}
                        type="button"
                        className={entry === currentPage ? "btn sm dark" : "btn ghost sm"}
                        aria-current={entry === currentPage ? "page" : undefined}
                        onClick={() => setPage(entry)}
                      >
                        {entry}
                      </button>
                    ),
                  )}
                  <button type="button" className="btn sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} aria-label="Следующая страница">
                    Вперёд ›
                  </button>
                </nav>
              </>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

/** The credit limit and how much of it the debt uses, as a small meter. */
function LimitCell({ row }: { row: ClientOverviewRow }) {
  if (row.debt === null) return <>—</>;
  if (row.creditLimit === null) return <span className="small">не задан</span>;
  const use = limitUse(row) ?? 0;
  const percent = Math.round(use * 100);
  const warn = use >= 0.8 && use <= 1;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <div className="meter" style={{ marginTop: 0, width: 88, flex: "none" }}>
        <i className={use > 1 ? "over" : warn ? "warn" : undefined} style={{ width: `${Math.min(percent, 100)}%` }} />
      </div>
      <span style={{ fontSize: 13 }} className={use > 1 ? "neg" : undefined}>
        {percent}% из {formatCompact(row.creditLimit)}
      </span>
    </div>
  );
}

/** The "⋯" of a client row: its quick actions in a small menu. */
function RowActions({ actions, onPick }: { actions: ReturnType<typeof useClientActions>; onPick: (action: ClientAction) => void }) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [pos]);
  return (
    <>
      <button
        type="button"
        className="btn sm ghost"
        aria-label="Действия с клиентом"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPos(pos ? null : { top: r.bottom + 4, left: Math.max(8, r.right - 200) });
        }}
      >
        ⋯
      </button>
      {pos && (
        <div className="col-filter-pop" style={{ top: pos.top, left: pos.left, width: 200, padding: 6 }} onMouseDown={(e) => e.stopPropagation()}>
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              className="menu-item"
              onClick={() => {
                setPos(null);
                onPick(a.key);
              }}
            >
              <a.icon size={16} aria-hidden /> {a.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
