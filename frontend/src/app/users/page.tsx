"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type Region, type RoleRecord, type UserRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { cellStyle, compactButtonStyle, formRowStyle, inputStyle, labelStyle, primaryButtonStyle, secondaryButtonStyle } from "@/lib/ui-styles";

const STATUS_LABELS: Record<UserRecord["status"], string> = {
  ACTIVE: "Активен",
  BLOCKED: "Заблокирован",
  ARCHIVED: "В архиве",
};

const errorMessage = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

export default function UsersPage() {
  const { user, accessToken, isLoading, can } = useAuth();
  const router = useRouter();

  const [users, setUsers] = useState<UserRecord[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [regions, setRegions] = useState<Region[]>([]);
  const [listError, setListError] = useState<string | null>(null);

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newFullName, setNewFullName] = useState("");
  const [newLogin, setNewLogin] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRoleId, setNewRoleId] = useState("");
  const [newRegionId, setNewRegionId] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editRoleId, setEditRoleId] = useState("");
  const [editRegionId, setEditRegionId] = useState("");
  const [editStatus, setEditStatus] = useState<UserRecord["status"]>("ACTIVE");
  const [editPassword, setEditPassword] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [newRegionName, setNewRegionName] = useState("");
  const [regionError, setRegionError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const loadUsers = useCallback(() => {
    if (!accessToken) return;
    api
      .listUsers(accessToken)
      .then(setUsers)
      .catch((err) => setListError(errorMessage(err, "Ошибка загрузки")));
  }, [accessToken]);

  const loadRegions = useCallback(() => {
    if (!accessToken) return;
    api.listRegions(accessToken).then(setRegions).catch(() => undefined);
  }, [accessToken]);

  useEffect(loadUsers, [loadUsers]);
  useEffect(loadRegions, [loadRegions]);

  // Role names for the pickers. Needs `system.roles`; someone who manages users but not roles
  // still gets the page, just without the ability to pick a role.
  useEffect(() => {
    if (!accessToken) return;
    api.listRoles(accessToken).then(setRoles).catch(() => undefined);
  }, [accessToken]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setCreateError(null);
    setIsCreating(true);
    try {
      await api.createUser(accessToken, {
        fullName: newFullName,
        login: newLogin,
        password: newPassword,
        roleId: newRoleId || undefined,
        regionId: newRegionId || undefined,
      });
      setNewFullName("");
      setNewLogin("");
      setNewPassword("");
      setNewRoleId("");
      setNewRegionId("");
      setShowCreateForm(false);
      loadUsers();
    } catch (err) {
      setCreateError(errorMessage(err, "Не удалось создать пользователя"));
    } finally {
      setIsCreating(false);
    }
  }

  function startEditing(u: UserRecord) {
    setEditingId(u.id);
    setEditRoleId(u.roleId ?? "");
    setEditRegionId(u.regionId ?? "");
    setEditStatus(u.status);
    setEditPassword("");
    setEditError(null);
  }

  async function handleSave(e: FormEvent, target: UserRecord) {
    e.preventDefault();
    if (!accessToken) return;
    setEditError(null);
    setIsSaving(true);
    try {
      // Only what actually changed: the server refuses a change to one's own role or status, and
      // sending them back unchanged-but-present would be read as an attempt.
      await api.updateUser(accessToken, target.id, {
        ...(editRoleId !== (target.roleId ?? "") ? { roleId: editRoleId || null } : {}),
        ...(editRegionId !== (target.regionId ?? "") ? { regionId: editRegionId || null } : {}),
        ...(editStatus !== target.status ? { status: editStatus } : {}),
        ...(editPassword ? { password: editPassword } : {}),
      });
      setEditingId(null);
      loadUsers();
    } catch (err) {
      setEditError(errorMessage(err, "Не удалось сохранить"));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleAddRegion(e: FormEvent) {
    e.preventDefault();
    if (!accessToken || !newRegionName.trim()) return;
    setRegionError(null);
    try {
      await api.createRegion(accessToken, newRegionName.trim());
      setNewRegionName("");
      loadRegions();
    } catch (err) {
      setRegionError(errorMessage(err, "Не удалось добавить регион — возможно, такой уже есть"));
    }
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const roleOptions = (
    <>
      <option value="">Без роли (нет доступа ни к чему)</option>
      {roles.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </>
  );
  const regionOptions = (
    <>
      <option value="">Без региона</option>
      {regions.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </>
  );

  return (
    <main style={{ padding: 32, maxWidth: 1080, margin: "0 auto" }}>
      <AppHeader title="Пользователи" />

      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 16 }}>
        <button onClick={() => setShowCreateForm((v) => !v)} style={primaryButtonStyle}>
          + Добавить пользователя
        </button>
      </div>

      {showCreateForm && (
        <form onSubmit={handleCreate} style={formRowStyle}>
          <label style={labelStyle}>
            ФИО
            <input value={newFullName} onChange={(e) => setNewFullName(e.target.value)} required style={inputStyle} />
          </label>
          <label style={labelStyle}>
            Логин
            <input value={newLogin} onChange={(e) => setNewLogin(e.target.value)} required autoComplete="off" style={inputStyle} />
          </label>
          <label style={labelStyle}>
            Пароль (от 8 символов)
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
              style={inputStyle}
            />
          </label>
          <label style={labelStyle}>
            Роль
            <select value={newRoleId} onChange={(e) => setNewRoleId(e.target.value)} style={inputStyle}>
              {roleOptions}
            </select>
          </label>
          <label style={labelStyle}>
            Регион
            <select value={newRegionId} onChange={(e) => setNewRegionId(e.target.value)} style={inputStyle}>
              {regionOptions}
            </select>
          </label>
          <button type="submit" disabled={isCreating} style={primaryButtonStyle}>
            {isCreating ? "Сохранение..." : "Создать"}
          </button>
          {createError && <p style={{ color: "var(--danger)", width: "100%" }}>{createError}</p>}
        </form>
      )}

      {listError && <p style={{ color: "var(--danger)" }}>{listError}</p>}

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-strong)" }}>
              <th style={cellStyle}>ФИО</th>
              <th style={cellStyle}>Логин</th>
              <th style={cellStyle}>Роль</th>
              <th style={cellStyle}>Регион</th>
              <th style={cellStyle}>Статус</th>
              <th style={cellStyle}>Последний вход</th>
              <th style={cellStyle} />
            </tr>
          </thead>
          <tbody>
            {users.map((u) =>
              editingId === u.id ? (
                <tr key={u.id} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td colSpan={7} style={{ padding: 12, background: "var(--surface-2)" }}>
                    <form onSubmit={(e) => handleSave(e, u)} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 14, alignSelf: "center", marginRight: 8 }}>
                        {u.fullName} ({u.login})
                      </strong>
                      <label style={labelStyle}>
                        Роль
                        <select value={editRoleId} onChange={(e) => setEditRoleId(e.target.value)} disabled={u.id === user.id} style={inputStyle}>
                          {roleOptions}
                        </select>
                      </label>
                      <label style={labelStyle}>
                        Регион
                        <select value={editRegionId} onChange={(e) => setEditRegionId(e.target.value)} style={inputStyle}>
                          {regionOptions}
                        </select>
                      </label>
                      <label style={labelStyle}>
                        Статус
                        <select
                          value={editStatus}
                          onChange={(e) => setEditStatus(e.target.value as UserRecord["status"])}
                          disabled={u.id === user.id}
                          style={inputStyle}
                        >
                          {Object.entries(STATUS_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label style={labelStyle}>
                        Новый пароль
                        <input
                          type="password"
                          value={editPassword}
                          onChange={(e) => setEditPassword(e.target.value)}
                          minLength={8}
                          placeholder="не менять"
                          autoComplete="new-password"
                          style={inputStyle}
                        />
                      </label>
                      <button type="submit" disabled={isSaving} style={primaryButtonStyle}>
                        {isSaving ? "Сохранение..." : "Сохранить"}
                      </button>
                      <button type="button" onClick={() => setEditingId(null)} style={secondaryButtonStyle}>
                        Отмена
                      </button>
                      {u.id === user.id && (
                        <p style={{ fontSize: 12, opacity: 0.65, width: "100%" }}>
                          Свою роль и статус изменить нельзя — иначе можно потерять доступ к системе.
                        </p>
                      )}
                      {editError && <p style={{ color: "var(--danger)", width: "100%" }}>{editError}</p>}
                    </form>
                  </td>
                </tr>
              ) : (
                <tr key={u.id} style={{ borderBottom: "1px solid var(--border)", opacity: u.status === "ACTIVE" ? 1 : 0.6 }}>
                  <td style={cellStyle}>{u.fullName}</td>
                  <td style={cellStyle}>{u.login}</td>
                  <td style={cellStyle}>{u.role?.name ?? "—"}</td>
                  <td style={cellStyle}>{u.region?.name ?? "—"}</td>
                  <td style={{ ...cellStyle, color: u.status === "BLOCKED" ? "var(--danger)" : "inherit" }}>{STATUS_LABELS[u.status]}</td>
                  <td style={cellStyle}>{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString("ru-RU") : "—"}</td>
                  <td style={cellStyle}>
                    <button onClick={() => startEditing(u)} style={compactButtonStyle}>
                      Изменить
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>

      <section style={{ marginTop: 40 }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>Регионы</h2>
        <p style={{ fontSize: 14, marginBottom: 12 }}>{regions.length > 0 ? regions.map((r) => r.name).join(" · ") : "Регионов пока нет"}</p>
        {can("system.settings") && (
          <form onSubmit={handleAddRegion} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input
              value={newRegionName}
              onChange={(e) => setNewRegionName(e.target.value)}
              placeholder="Название нового региона"
              style={inputStyle}
            />
            <button type="submit" style={secondaryButtonStyle}>
              Добавить регион
            </button>
            {regionError && <span style={{ color: "var(--danger)", fontSize: 13 }}>{regionError}</span>}
          </form>
        )}
      </section>
    </main>
  );
}
