"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  api,
  ApiError,
  type ClientBonusBalance,
  type ClientRecord,
  type ClientStatus,
  type CreditLimitRecord,
  type DebtRecord,
  type OutletRecord, CLIENT_TYPE_LABELS, type ClientType } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { DownloadFileButton, UploadButton } from "@/components/file-controls";
import { ClientPurchaseHistory } from "@/components/client-purchase-history";
import { formatBonusQuantity } from "@/lib/bonus-labels";
import { cellStyle, compactButtonStyle, formRowStyle, infoLineStyle, inputStyle, labelStyle, primaryButtonStyle, secondaryButtonStyle } from "@/lib/ui-styles";

const STATUS_LABELS: Record<ClientStatus, string> = {
  ACTIVE: "Активный",
  TEMPORARILY_INACTIVE: "Временно не работает",
  BLOCKED: "Заблокирован",
  ARCHIVED: "Архивный",
};

export default function ClientDetailPage() {
  return (
    <Suspense
      fallback={
        <main style={{ padding: 32 }}>
          <p>Загрузка...</p>
        </main>
      }
    >
      <ClientDetailContent />
    </Suspense>
  );
}

function ClientDetailContent() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();
  const params = useParams<{ id: string }>();

  const [client, setClient] = useState<ClientRecord | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showLegalEntityForm, setShowLegalEntityForm] = useState(false);
  const [leName, setLeName] = useState("");
  const [leInn, setLeInn] = useState("");
  const [leError, setLeError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [creditLimits, setCreditLimits] = useState<Record<string, CreditLimitRecord | null>>({});
  const [editingLimitFor, setEditingLimitFor] = useState<string | null>(null);
  const [newLimitAmount, setNewLimitAmount] = useState("");
  const [limitError, setLimitError] = useState<string | null>(null);
  const [debts, setDebts] = useState<Record<string, DebtRecord | null>>({});
  // null = not loaded or not permitted (bonuses.view) — the line is simply hidden then.
  const [bonuses, setBonuses] = useState<ClientBonusBalance[] | null>(null);

  // every client, for the dealer pickers (only loaded for those who may edit)
  const [allClients, setAllClients] = useState<ClientRecord[]>([]);
  const [dealerError, setDealerError] = useState<string | null>(null);
  const [showSubForm, setShowSubForm] = useState(false);
  const [subName, setSubName] = useState("");
  const [subPhone, setSubPhone] = useState("");
  const [subAttachId, setSubAttachId] = useState("");
  const [isSubmittingSub, setIsSubmittingSub] = useState(false);

  const [outlets, setOutlets] = useState<OutletRecord[]>([]);
  const [showOutletForm, setShowOutletForm] = useState(false);
  const [outletName, setOutletName] = useState("");
  const [outletAddress, setOutletAddress] = useState("");
  const [outletError, setOutletError] = useState<string | null>(null);
  const [isSubmittingOutlet, setIsSubmittingOutlet] = useState(false);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .getClient(accessToken, params.id)
      .then(setClient)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken, params.id]);

  const loadOutlets = useCallback(() => {
    if (!accessToken) return;
    api
      .listOutlets(accessToken, { clientId: params.id })
      .then(setOutlets)
      .catch(() => undefined);
  }, [accessToken, params.id]);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useEffect(load, [load]);
  useEffect(loadOutlets, [loadOutlets]);

  const loadAllClients = useCallback(() => {
    if (!accessToken || !can("clients.edit")) return;
    api.listClients(accessToken).then(setAllClients).catch(() => undefined);
  }, [accessToken, can]);
  useEffect(loadAllClients, [loadAllClients]);

  async function setDealer(clientId: string, dealerId: string | null) {
    if (!accessToken) return;
    setDealerError(null);
    try {
      await api.updateClient(accessToken, clientId, { dealerId });
      load();
      loadAllClients();
    } catch (err) {
      setDealerError(err instanceof ApiError ? err.message : "Не удалось сохранить");
    }
  }

  async function handleCreateSub(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || !client) return;
    setDealerError(null);
    setIsSubmittingSub(true);
    try {
      // the dealer's customer lives in the dealer's region, with the dealer's manager
      await api.createClient(accessToken, {
        name: subName,
        phone: subPhone || undefined,
        regionId: client.regionId,
        assignedManagerId: client.assignedManagerId,
        dealerId: client.id,
      });
      setSubName("");
      setSubPhone("");
      setShowSubForm(false);
      load();
      loadAllClients();
    } catch (err) {
      setDealerError(err instanceof ApiError ? err.message : "Не удалось добавить клиента");
    } finally {
      setIsSubmittingSub(false);
    }
  }

  useEffect(() => {
    if (!accessToken) return;
    api
      .getClientBonuses(accessToken, params.id)
      .then(setBonuses)
      .catch(() => undefined);
  }, [accessToken, params.id]);

  const loadCreditLimits = useCallback(() => {
    if (!accessToken || !client?.legalEntities) return;
    Promise.all(
      client.legalEntities.map((le) =>
        api
          .getCurrentCreditLimit(accessToken, le.id)
          .catch(() => null)
          .then((limit) => [le.id, limit] as const),
      ),
    ).then((entries) => setCreditLimits(Object.fromEntries(entries)));
  }, [accessToken, client]);

  useEffect(loadCreditLimits, [loadCreditLimits]);

  const loadDebts = useCallback(() => {
    if (!accessToken || !client?.legalEntities) return;
    Promise.all(
      client.legalEntities.map((le) =>
        api
          .getLegalEntityDebt(accessToken, le.id)
          .catch(() => null)
          .then((debt) => [le.id, debt] as const),
      ),
    ).then((entries) => setDebts(Object.fromEntries(entries)));
  }, [accessToken, client]);

  useEffect(loadDebts, [loadDebts]);

  async function submitCreditLimit(e: FormEvent, legalEntityId: string) {
    e.preventDefault();
    if (!accessToken) return;
    const amount = Number(newLimitAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    setLimitError(null);
    try {
      await api.createCreditLimit(accessToken, legalEntityId, { amount });
      setEditingLimitFor(null);
      setNewLimitAmount("");
      loadCreditLimits();
    } catch (err) {
      setLimitError(err instanceof ApiError ? err.message : "Не удалось установить лимит");
    }
  }

  async function handleCreateLegalEntity(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setLeError(null);
    setIsSubmitting(true);
    try {
      await api.createLegalEntity(accessToken, params.id, { name: leName, inn: leInn });
      setLeName("");
      setLeInn("");
      setShowLegalEntityForm(false);
      load();
    } catch (err) {
      setLeError(err instanceof ApiError ? err.message : "Не удалось создать юрлицо");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateOutlet(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || !client) return;
    setOutletError(null);
    setIsSubmittingOutlet(true);
    try {
      await api.createOutlet(accessToken, {
        clientId: params.id,
        regionId: client.regionId,
        name: outletName,
        address: outletAddress || undefined,
      });
      setOutletName("");
      setOutletAddress("");
      setShowOutletForm(false);
      loadOutlets();
    } catch (err) {
      setOutletError(err instanceof ApiError ? err.message : "Не удалось создать точку");
    } finally {
      setIsSubmittingOutlet(false);
    }
  }

  async function handleArchive() {
    if (!accessToken) return;
    await api
      .archiveClient(accessToken, params.id)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Не удалось архивировать"));
    load();
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  return (
    <main style={{ padding: 32, maxWidth: 960, margin: "0 auto" }}>
      <AppHeader title="Клиенты" />

      {loadError && <p style={{ color: "var(--danger)" }}>{loadError}</p>}

      {client && (
        <>
          <section
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              marginBottom: 24,
              padding: 16,
              border: "1px solid var(--border-strong)",
              borderRadius: 8,
            }}
          >
            <div>
              <h2 style={{ fontSize: 18, marginBottom: 6 }}>{client.name}</h2>

              <p style={infoLineStyle}>Регион: {client.region.name}</p>
              <p style={infoLineStyle}>
                Тип клиента:{" "}
                {can("clients.edit") ? (
                  <select
                    value={client.clientType ?? ""}
                    onChange={(e) => {
                      if (!accessToken) return;
                      api
                        .updateClient(accessToken, client.id, { clientType: (e.target.value || null) as ClientType })
                        .then(load)
                        .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Не удалось сохранить тип"));
                    }}
                    className="input"
                    style={{ display: "inline-block", width: "auto", height: 34, padding: "0 10px" }}
                  >
                    <option value="">не указан</option>
                    {(Object.keys(CLIENT_TYPE_LABELS) as ClientType[]).map((t) => (
                      <option key={t} value={t}>
                        {CLIENT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                ) : (
                  (client.clientType && CLIENT_TYPE_LABELS[client.clientType]) ?? "не указан"
                )}
              </p>
              {(client.dealer || (client.clientType !== "DEALER" && (client.dealerClients ?? []).length === 0)) && (
                <p style={infoLineStyle}>
                  Дилер:{" "}
                  {can("clients.edit") ? (
                    <select
                      value={client.dealerId ?? ""}
                      onChange={(e) => setDealer(client.id, e.target.value || null)}
                      className="input"
                      style={{ display: "inline-block", width: "auto", height: 34, padding: "0 10px" }}
                    >
                      <option value="">нет — наш прямой клиент</option>
                      {allClients
                        .filter((c) => c.clientType === "DEALER" && !c.dealerId && c.id !== client.id)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  ) : (
                    !client.dealer && "нет — наш прямой клиент"
                  )}
                  {client.dealer && (
                    <>
                      {" "}
                      <Link href={`/clients/${client.dealer.id}`} style={{ textDecoration: "underline" }}>
                        {can("clients.edit") ? "открыть" : client.dealer.name}
                      </Link>
                    </>
                  )}
                </p>
              )}
              {client.dealer && (
                <p style={{ ...infoLineStyle, color: "var(--muted, #666)" }}>Заказы, оплаты и долг — через дилера «{client.dealer.name}».</p>
              )}
              {dealerError && <p style={{ color: "var(--danger)" }}>{dealerError}</p>}
              <p style={infoLineStyle}>Менеджер: {client.assignedManager.fullName}</p>
              <p style={infoLineStyle}>Статус: {STATUS_LABELS[client.status]}</p>
              {client.phone && <p style={infoLineStyle}>Телефон: {client.phone}</p>}
              {client.contactPerson && <p style={infoLineStyle}>Контактное лицо: {client.contactPerson}</p>}
              {client.comment && <p style={infoLineStyle}>Комментарий: {client.comment}</p>}
              {bonuses && (
                <p style={infoLineStyle}>
                  Бонусы: {bonuses.length > 0 ? bonuses.map((b) => `${formatBonusQuantity(b.balance)} ${b.unit}`).join(" · ") : "нет"}{" "}
                  <Link href={`/bonuses/${client.id}`} style={{ textDecoration: "underline" }}>
                    история и операции
                  </Link>
                </p>
              )}
            </div>
            {client.status !== "ARCHIVED" && (
              <button onClick={handleArchive} style={secondaryButtonStyle}>
                Архивировать
              </button>
            )}
          </section>

          {client.clientType === "DEALER" && !client.dealer && (
            <section style={{ marginBottom: 32 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 12, flexWrap: "wrap" }}>
                <h3 style={{ fontSize: 16 }}>Клиенты дилера ({(client.dealerClients ?? []).length})</h3>
                {can("clients.create") && (
                  <button onClick={() => setShowSubForm((v) => !v)} style={primaryButtonStyle}>
                    + Добавить клиента дилера
                  </button>
                )}
              </div>

              {showSubForm && (
                <form onSubmit={handleCreateSub} style={formRowStyle}>
                  <label style={labelStyle}>
                    Название
                    <input value={subName} onChange={(e) => setSubName(e.target.value)} required style={inputStyle} />
                  </label>
                  <label style={labelStyle}>
                    Телефон
                    <input value={subPhone} onChange={(e) => setSubPhone(e.target.value)} style={inputStyle} />
                  </label>
                  <button type="submit" disabled={isSubmittingSub} style={primaryButtonStyle}>
                    {isSubmittingSub ? "Добавляем..." : "Добавить"}
                  </button>
                </form>
              )}

              {can("clients.edit") && (
                <div style={{ ...formRowStyle, alignItems: "center" }}>
                  <span style={{ fontSize: 14 }}>Привязать уже заведённого клиента:</span>
                  <select value={subAttachId} onChange={(e) => setSubAttachId(e.target.value)} className="input" style={{ width: "auto", minWidth: 240 }}>
                    <option value="">выберите клиента</option>
                    {allClients
                      .filter((c) => c.id !== client.id && c.dealerId !== client.id && c._count.dealerClients === 0 && c.status !== "ARCHIVED")
                      .sort((a, b) => a.name.localeCompare(b.name, "ru"))
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.dealer ? ` (сейчас у «${c.dealer.name}»)` : ""}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    style={secondaryButtonStyle}
                    disabled={!subAttachId}
                    onClick={() => {
                      setDealer(subAttachId, client.id);
                      setSubAttachId("");
                    }}
                  >
                    Привязать
                  </button>
                </div>
              )}

              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
                    <th style={cellStyle}>Клиент</th>
                    <th style={cellStyle}>Тип</th>
                    <th style={cellStyle}>Телефон</th>
                    <th style={cellStyle}>Регион</th>
                    <th style={cellStyle}>Статус</th>
                    {can("clients.edit") && <th style={cellStyle} />}
                  </tr>
                </thead>
                <tbody>
                  {(client.dealerClients ?? []).map((c) => (
                    <tr key={c.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={cellStyle}>
                        <Link href={`/clients/${c.id}`} style={{ textDecoration: "underline" }}>
                          {c.name}
                        </Link>
                      </td>
                      <td style={cellStyle}>{c.clientType ? CLIENT_TYPE_LABELS[c.clientType] : "—"}</td>
                      <td style={cellStyle}>{c.phone ?? "—"}</td>
                      <td style={cellStyle}>{c.region.name}</td>
                      <td style={cellStyle}>{STATUS_LABELS[c.status]}</td>
                      {can("clients.edit") && (
                        <td style={cellStyle}>
                          <button type="button" style={compactButtonStyle} onClick={() => setDealer(c.id, null)}>
                            Отвязать
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {(client.dealerClients ?? []).length === 0 && (
                    <tr>
                      <td style={cellStyle} colSpan={6}>
                        У дилера пока нет клиентов в базе
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>
          )}

          {can("orders.view") && <ClientPurchaseHistory clientId={client.id} />}

          <section style={{ marginBottom: 32 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ fontSize: 16 }}>Юридические лица</h3>
              <button onClick={() => setShowLegalEntityForm((v) => !v)} style={primaryButtonStyle}>
                + Добавить юрлицо
              </button>
            </div>

            {limitError && <p style={{ color: "var(--danger)" }}>{limitError}</p>}

            {showLegalEntityForm && (
              <form onSubmit={handleCreateLegalEntity} style={formRowStyle}>
                <label style={labelStyle}>
                  Наименование
                  <input value={leName} onChange={(e) => setLeName(e.target.value)} required style={inputStyle} />
                </label>
                <label style={labelStyle}>
                  ИНН
                  <input value={leInn} onChange={(e) => setLeInn(e.target.value)} required style={inputStyle} />
                </label>
                <button type="submit" disabled={isSubmitting} style={primaryButtonStyle}>
                  {isSubmitting ? "Создание..." : "Создать"}
                </button>
                {leError && <p style={{ color: "var(--danger)", width: "100%" }}>{leError}</p>}
              </form>
            )}

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
                  <th style={cellStyle}>Наименование</th>
                  <th style={cellStyle}>ИНН</th>
                  <th style={cellStyle}>Договор</th>
                  <th style={cellStyle}>Долг</th>
                  <th style={cellStyle}>Кредитный лимит</th>
                  <th style={cellStyle}>Статус</th>
                </tr>
              </thead>
              <tbody>
                {(client.legalEntities ?? []).map((le) => (
                  <tr key={le.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={cellStyle}>{le.name}</td>
                    <td style={cellStyle}>{le.inn}</td>
                    <td style={cellStyle}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        {le.contractNumber ?? "—"}
                        {le.contractFileUrl && <DownloadFileButton url={le.contractFileUrl} label="Скачать файл" />}
                        {can("clients.edit") && accessToken && (
                          <UploadButton
                            label={le.contractFileUrl ? "Заменить" : "Прикрепить файл"}
                            accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
                            onUpload={(file) => api.uploadContractFile(accessToken, le.id, file).then(load)}
                          />
                        )}
                      </span>
                    </td>
                    <td style={cellStyle}>
                      {debts[le.id] ? Number(debts[le.id]!.totalDebt).toLocaleString("ru-RU") : "—"}
                      {debts[le.id] && Number(debts[le.id]!.overdueDebt) > 0 && (
                        <span style={{ color: "var(--danger)" }}> (просрочено {debts[le.id]!.daysOverdue} дн.)</span>
                      )}
                    </td>
                    <td style={cellStyle}>
                      {editingLimitFor === le.id ? (
                        <form
                          onSubmit={(e) => submitCreditLimit(e, le.id)}
                          style={{ display: "flex", gap: 4, alignItems: "center" }}
                        >
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={newLimitAmount}
                            onChange={(ev) => setNewLimitAmount(ev.target.value)}
                            placeholder="Сумма"
                            required
                            autoFocus
                            style={{ ...inputStyle, width: 120, padding: "2px 6px" }}
                          />
                          <button type="submit" style={{ ...primaryButtonStyle, padding: "2px 8px", fontSize: 12 }}>
                            ОК
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingLimitFor(null)}
                            style={compactButtonStyle}
                          >
                            Отмена
                          </button>
                        </form>
                      ) : (
                        <>
                          {creditLimits[le.id] ? Number(creditLimits[le.id]!.amount).toLocaleString("ru-RU") : "Не задан"}{" "}
                          <button
                            onClick={() => {
                              setEditingLimitFor(le.id);
                              setNewLimitAmount("");
                            }}
                            style={compactButtonStyle}
                          >
                            Изменить
                          </button>
                        </>
                      )}
                    </td>
                    <td style={cellStyle}>{le.status === "ACTIVE" ? "Активно" : "Архив"}</td>
                  </tr>
                ))}
                {(client.legalEntities ?? []).length === 0 && (
                  <tr>
                    <td style={cellStyle} colSpan={6}>
                      Юридических лиц пока нет
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>

          <section>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ fontSize: 16 }}>Торговые точки</h3>
              <button onClick={() => setShowOutletForm((v) => !v)} style={primaryButtonStyle}>
                + Добавить точку
              </button>
            </div>

            {showOutletForm && (
              <form onSubmit={handleCreateOutlet} style={formRowStyle}>
                <label style={labelStyle}>
                  Название
                  <input value={outletName} onChange={(e) => setOutletName(e.target.value)} required style={inputStyle} />
                </label>
                <label style={labelStyle}>
                  Адрес
                  <input value={outletAddress} onChange={(e) => setOutletAddress(e.target.value)} style={inputStyle} />
                </label>
                <button type="submit" disabled={isSubmittingOutlet} style={primaryButtonStyle}>
                  {isSubmittingOutlet ? "Создание..." : "Создать"}
                </button>
                {outletError && <p style={{ color: "var(--danger)", width: "100%" }}>{outletError}</p>}
              </form>
            )}

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
                  <th style={cellStyle}>Название</th>
                  <th style={cellStyle}>Адрес</th>
                  <th style={cellStyle}>Регион</th>
                  <th style={cellStyle}>Менеджер</th>
                  <th style={cellStyle}>Статус</th>
                </tr>
              </thead>
              <tbody>
                {outlets.map((o) => (
                  <tr key={o.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={cellStyle}>{o.name}</td>
                    <td style={cellStyle}>{o.address ?? "—"}</td>
                    <td style={cellStyle}>{o.region.name}</td>
                    <td style={cellStyle}>{o.assignedManager.fullName}</td>
                    <td style={cellStyle}>{o.status === "ACTIVE" ? "Активна" : "Архив"}</td>
                  </tr>
                ))}
                {outlets.length === 0 && (
                  <tr>
                    <td style={cellStyle} colSpan={5}>
                      Торговых точек пока нет
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        </>
      )}
    </main>
  );
}
