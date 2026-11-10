"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError, type TelegramStatus } from "@/lib/api-client";
import { primaryButtonStyle, secondaryButtonStyle } from "@/lib/ui-styles";

/** While the user is over in Telegram pressing Start, how often to ask the server "linked yet?". */
const LINK_POLL_MS = 3000;

const boxStyle = { padding: 16, marginBottom: 24, border: "1px solid var(--border-strong)", borderRadius: 8 };
const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** §41: the user's own Telegram link and which events are copied there. */
export function TelegramSettings() {
  const { accessToken } = useAuth();
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [deepLink, setDeepLink] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    api.getTelegramStatus(accessToken).then(setStatus).catch(() => undefined);
  }, [accessToken]);

  // Waiting for the user to press Start in Telegram: poll until the link shows up.
  const waitingForStart = deepLink !== null && status?.linked === false;
  useEffect(() => {
    if (!accessToken || !waitingForStart) return;
    const timer = setInterval(() => {
      api.getTelegramStatus(accessToken).then(setStatus).catch(() => undefined);
    }, LINK_POLL_MS);
    return () => clearInterval(timer);
  }, [accessToken, waitingForStart]);

  if (!accessToken || !status) return null;
  const token = accessToken;

  function run(action: () => Promise<void>, fallback: string) {
    setError(null);
    setNote(null);
    action().catch((err) => setError(errorText(err, fallback)));
  }

  const connect = () =>
    run(async () => {
      setDeepLink((await api.createTelegramLink(token)).deepLink);
    }, "Не удалось получить ссылку");

  const disconnect = () =>
    run(async () => {
      setStatus(await api.unlinkTelegram(token));
      setDeepLink(null);
    }, "Не удалось отключить");

  const toggleEvent = (key: string, on: boolean) =>
    run(async () => {
      const events = on ? [...status.events, key] : status.events.filter((e) => e !== key);
      setStatus(await api.setTelegramEvents(token, events));
    }, "Не удалось сохранить");

  const sendTest = () =>
    run(async () => {
      const { sent } = await api.sendTelegramTest(token);
      if (sent) setNote("Тестовое сообщение отправлено — проверьте Telegram.");
      else {
        setError("Telegram не принял сообщение — возможно, бот заблокирован. Подключите его заново.");
        setStatus(await api.getTelegramStatus(token));
      }
    }, "Не удалось отправить");

  return (
    <section style={boxStyle}>
      <h2 style={{ fontSize: 16, marginBottom: 8 }}>Уведомления в Telegram</h2>

      {!status.enabled && (
        <p style={{ fontSize: 14, opacity: 0.75 }}>
          Пока не настроены. Чтобы их включить, администратор должен указать токен Telegram-бота в настройках сервера.
        </p>
      )}

      {status.enabled && !status.linked && (
        <>
          {!deepLink ? (
            <>
              <p style={{ fontSize: 14, marginBottom: 10 }}>Получайте уведомления CRM в Telegram.</p>
              <button onClick={connect} style={primaryButtonStyle}>
                Подключить Telegram
              </button>
            </>
          ) : (
            <ol style={{ fontSize: 14, paddingLeft: 20, lineHeight: 1.7 }}>
              <li>
                Откройте бота:{" "}
                <a href={deepLink} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>
                  {deepLink.split("?")[0]}
                </a>
              </li>
              <li>Нажмите в Telegram кнопку «Start» («Запустить»).</li>
              <li>Вернитесь сюда — страница сама покажет, что всё подключено. Ссылка действует 15 минут.</li>
            </ol>
          )}
        </>
      )}

      {status.enabled && status.linked && (
        <>
          <p style={{ fontSize: 14, marginBottom: 10 }}>
            <span style={{ color: "var(--success)" }}>Telegram подключён.</span> Что присылать:
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 6, marginBottom: 12 }}>
            {status.availableEvents.map((event) => (
              <label key={event.key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                <input type="checkbox" checked={status.events.includes(event.key)} onChange={(e) => toggleEvent(event.key, e.target.checked)} />
                {event.label}
              </label>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button onClick={sendTest} style={secondaryButtonStyle}>
              Отправить тестовое сообщение
            </button>
            <button onClick={disconnect} style={secondaryButtonStyle}>
              Отключить Telegram
            </button>
          </div>
        </>
      )}

      {note && <p style={{ color: "var(--success)", fontSize: 14, marginTop: 10 }}>{note}</p>}
      {error && <p style={{ color: "var(--danger)", fontSize: 14, marginTop: 10 }}>{error}</p>}
    </section>
  );
}
