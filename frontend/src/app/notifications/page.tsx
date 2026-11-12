"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type NotificationRecord } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { TelegramSettings } from "@/components/telegram-settings";
import { inputStyle, secondaryButtonStyle } from "@/lib/ui-styles";

/** Where "Открыть" leads for the thing a notification is about. */
function resourceHref(n: NotificationRecord): string | null {
  if (n.resource === "Order" && n.resourceId) return `/orders/${n.resourceId}`;
  if (n.resource === "Approval") return "/approvals";
  if (n.resource === "LegalEntity") return "/debts";
  if (n.resource === "Weighing") return "/weighing";
  return null;
}

export default function NotificationsPage() {
  const { user, accessToken, isLoading } = useAuth();
  const router = useRouter();

  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [onlyUnread, setOnlyUnread] = useState(false);
  // Bumped after every read/read-all so the header's unread badge refetches.
  const [headerRefreshKey, setHeaderRefreshKey] = useState(0);

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  const load = useCallback(() => {
    if (!accessToken) return;
    api
      .listNotifications(accessToken)
      .then((list) => {
        setNotifications(list);
        setHeaderRefreshKey((k) => k + 1);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Ошибка загрузки"));
  }, [accessToken]);

  useEffect(load, [load]);

  function markRead(id: string) {
    if (!accessToken) return;
    setError(null);
    api
      .markNotificationRead(accessToken, id)
      .then(load)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось отметить"));
  }

  function markAllRead() {
    if (!accessToken) return;
    setError(null);
    api
      .markAllNotificationsRead(accessToken)
      .then(load)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Не удалось отметить"));
  }

  if (isLoading || !user) {
    return (
      <main style={{ padding: 32 }}>
        <p>Загрузка...</p>
      </main>
    );
  }

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const visible = onlyUnread ? notifications.filter((n) => !n.isRead) : notifications;

  return (
    <main>
      <AppHeader title="Уведомления и Telegram" hint="Что произошло по вашим клиентам и заказам. Подключите Telegram, чтобы получать то же самое в мессенджер." refreshKey={headerRefreshKey} />

      <TelegramSettings />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14 }}>
          <input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} style={inputStyle} />
          Только непрочитанные ({unreadCount})
        </label>
        <button onClick={markAllRead} disabled={unreadCount === 0} style={{ ...secondaryButtonStyle, opacity: unreadCount === 0 ? 0.5 : 1 }}>
          Отметить все прочитанными
        </button>
      </div>

      {error && <p style={{ color: "var(--danger)" }}>{error}</p>}

      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {visible.map((n) => {
          const href = resourceHref(n);
          return (
            <li
              key={n.id}
              style={{
                display: "flex",
                gap: 12,
                alignItems: "flex-start",
                padding: "12px 8px",
                borderBottom: "1px solid var(--border)",
                opacity: n.isRead ? 0.65 : 1,
              }}
            >
              <span
                aria-hidden
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  marginTop: 6,
                  flexShrink: 0,
                  background: n.isRead ? "transparent" : "var(--accent)",
                }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: 14, fontWeight: n.isRead ? 400 : 600 }}>{n.title}</p>
                <p style={{ fontSize: 14, opacity: 0.85, overflowWrap: "anywhere" }}>{n.message}</p>
                <p style={{ fontSize: 12, opacity: 0.6, marginTop: 2 }}>{new Date(n.createdAt).toLocaleString("ru-RU")}</p>
              </div>
              <div style={{ display: "flex", gap: 8, flexShrink: 0, alignItems: "center", fontSize: 14 }}>
                {href && (
                  <Link href={href} style={{ textDecoration: "underline" }}>
                    Открыть
                  </Link>
                )}
                {!n.isRead && (
                  <button onClick={() => markRead(n.id)} style={secondaryButtonStyle}>
                    Прочитано
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {visible.length === 0 && !error && (
          <li style={{ padding: "12px 8px", fontSize: 14 }}>{onlyUnread ? "Непрочитанных уведомлений нет" : "Уведомлений пока нет"}</li>
        )}
      </ul>
    </main>
  );
}
