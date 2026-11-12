"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type PermissionDefinition, type PermissionScope, type RoleRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { compactButtonStyle, inputStyle, labelStyle, primaryButtonStyle, secondaryButtonStyle } from "@/lib/ui-styles";

const RESOURCE_LABELS: Record<string, string> = {
  CLIENTS: "Клиенты",
  ORDERS: "Заказы",
  FINANCE: "Финансы",
  BONUSES: "Бонусы",
  WAREHOUSE: "Склад",
  WEIGHING: "Весовая",
  PRODUCTS: "Товары",
  APPROVALS: "Согласования",
  SYSTEM: "Система",
};

const SCOPE_LABELS: Record<PermissionScope, string> = {
  OWN: "только свои",
  REGION: "свой регион",
  BUSINESS_UNIT: "бизнес-направление",
  COMPANY: "вся компания",
};

/** What the role being edited grants: permission code -> scope. A code that is absent is not granted. */
type Draft = Record<string, PermissionScope>;

const NEW_ROLE = "new";

export default function RolesPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();

  const [catalog, setCatalog] = useState<PermissionDefinition[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draft, setDraft] = useState<Draft>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const loadRoles = useCallback(() => {
    if (!accessToken) return;
    api
      .listRoles(accessToken)
      .then(setRoles)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  useEffect(loadRoles, [loadRoles]);

  useEffect(() => {
    if (!accessToken) return;
    api.listPermissionCatalog(accessToken).then(setCatalog).catch(() => undefined);
  }, [accessToken]);

  function openRole(role: RoleRecord) {
    setSelectedId(role.id);
    setDraftName(role.name);
    setDraft(Object.fromEntries(role.permissions.map((p) => [p.permissionCode, p.scope])));
    setSaveError(null);
    setSavedNote(null);
  }

  function openNewRole() {
    setSelectedId(NEW_ROLE);
    setDraftName("");
    setDraft({});
    setSaveError(null);
    setSavedNote(null);
  }

  function toggle(permission: PermissionDefinition, granted: boolean) {
    setDraft((current) => {
      const next = { ...current };
      if (granted) next[permission.code] = "COMPANY";
      else delete next[permission.code];
      return next;
    });
  }

  function setGroup(permissions: PermissionDefinition[], granted: boolean) {
    setDraft((current) => {
      const next = { ...current };
      for (const p of permissions) {
        if (granted) next[p.code] = next[p.code] ?? "COMPANY";
        else delete next[p.code];
      }
      return next;
    });
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || !selectedId) return;
    setSaveError(null);
    setSavedNote(null);
    setIsSaving(true);
    const input = {
      name: draftName.trim(),
      permissions: Object.entries(draft).map(([code, scope]) => ({ code, scope })),
    };
    try {
      const saved = selectedId === NEW_ROLE ? await api.createRole(accessToken, input) : await api.updateRole(accessToken, selectedId, input);
      setSelectedId(saved.id);
      setSavedNote("Сохранено. Пользователи с этой ролью получат новые права при следующем действии в системе.");
      loadRoles();
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Не удалось сохранить роль");
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const resources = [...new Set(catalog.map((p) => p.resource))];

  return (
    <main>
      <AppHeader title="Настройки" hint="Отметьте, что роль может делать, и на что действует право: только свои клиенты, свой регион или вся компания." />

      {loadError && <p style={{ color: "var(--danger)" }}>{loadError}</p>}

      <div style={{ display: "flex", gap: 24, alignItems: "flex-start", flexWrap: "wrap" }}>
        <aside style={{ width: 260, flexShrink: 0 }}>
          {roles.map((role) => (
            <button
              key={role.id}
              onClick={() => openRole(role)}
              style={{
                ...secondaryButtonStyle,
                display: "block",
                width: "100%",
                textAlign: "left",
                marginBottom: 8,
                padding: "10px 12px",
                borderColor: selectedId === role.id ? "var(--accent)" : "var(--border-strong)",
              }}
            >
              <span style={{ fontWeight: 600 }}>{role.name}</span>
              <span style={{ display: "block", fontSize: 12, opacity: 0.7, marginTop: 2 }}>
                пользователей: {role._count.users} · прав: {role.permissions.length}
              </span>
            </button>
          ))}
          <button onClick={openNewRole} style={{ ...primaryButtonStyle, width: "100%" }}>
            + Новая роль
          </button>
        </aside>

        <section style={{ flex: 1, minWidth: 320 }}>
          {!selectedId && <p style={{ fontSize: 14, opacity: 0.8 }}>Выберите роль слева или создайте новую.</p>}

          {selectedId && (
            <form onSubmit={handleSave}>
              <label style={{ ...labelStyle, maxWidth: 360, marginBottom: 12 }}>
                Название роли
                <input value={draftName} onChange={(e) => setDraftName(e.target.value)} required style={inputStyle} />
              </label>
              <p style={{ fontSize: 12, opacity: 0.65, marginBottom: 16 }}>
                Отметьте, что роль может делать. Для отмеченного права выберите, на что оно действует: «только свои» — клиенты и заказы,
                закреплённые за самим сотрудником; «свой регион» — весь его регион; «вся компания» — без ограничений.
              </p>

              {resources.map((resource) => {
                const permissions = catalog.filter((p) => p.resource === resource);
                return (
                  <fieldset key={resource} style={{ border: "1px solid var(--border-strong)", borderRadius: 8, padding: 12, marginBottom: 12 }}>
                    <legend style={{ fontSize: 14, fontWeight: 600, padding: "0 6px" }}>{RESOURCE_LABELS[resource] ?? resource}</legend>
                    <div style={{ display: "flex", gap: 8, marginBottom: 8, fontSize: 12 }}>
                      <button type="button" onClick={() => setGroup(permissions, true)} style={compactButtonStyle}>
                        отметить все
                      </button>
                      <button type="button" onClick={() => setGroup(permissions, false)} style={compactButtonStyle}>
                        снять все
                      </button>
                    </div>
                    {permissions.map((permission) => {
                      const scope = draft[permission.code];
                      const granted = scope !== undefined;
                      return (
                        <div key={permission.code} style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 0", fontSize: 14 }}>
                          <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, cursor: "pointer" }}>
                            <input type="checkbox" checked={granted} onChange={(e) => toggle(permission, e.target.checked)} />
                            {permission.label}
                          </label>
                          {granted && permission.scopable && (
                            <select
                              value={scope}
                              onChange={(e) => setDraft((current) => ({ ...current, [permission.code]: e.target.value as PermissionScope }))}
                              aria-label={`Область доступа: ${permission.label}`}
                              style={{ ...inputStyle, padding: "3px 6px", fontSize: 13 }}
                            >
                              <option value="OWN">{SCOPE_LABELS.OWN}</option>
                              <option value="REGION">{SCOPE_LABELS.REGION}</option>
                              {/* Business units aren't modelled yet, so it isn't offered — but a role that already has it keeps it. */}
                              {scope === "BUSINESS_UNIT" && <option value="BUSINESS_UNIT">{SCOPE_LABELS.BUSINESS_UNIT}</option>}
                              <option value="COMPANY">{SCOPE_LABELS.COMPANY}</option>
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </fieldset>
                );
              })}

              <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <button type="submit" disabled={isSaving} style={primaryButtonStyle}>
                  {isSaving ? "Сохранение..." : selectedId === NEW_ROLE ? "Создать роль" : "Сохранить роль"}
                </button>
                {saveError && <span style={{ color: "var(--danger)", fontSize: 14 }}>{saveError}</span>}
                {savedNote && <span style={{ color: "var(--success)", fontSize: 14 }}>{savedNote}</span>}
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
