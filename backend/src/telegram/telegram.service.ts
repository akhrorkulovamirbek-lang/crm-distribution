import { randomBytes } from 'node:crypto';
import { BadRequestException, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { TELEGRAM_EVENT_GROUPS, TELEGRAM_EVENT_KEYS, isTelegramEventEnabled } from './telegram-events.js';

const LINK_CODE_TTL_MS = 15 * 60 * 1000;
/** How long one getUpdates call waits for messages (Telegram's long polling). */
const POLL_SECONDS = 25;
const RETRY_AFTER_ERROR_MS = 5000;

class TelegramApiError extends Error {
  constructor(
    public readonly code: number,
    description: string,
  ) {
    super(description);
  }
}

interface TelegramUpdate {
  update_id: number;
  message?: { text?: string; chat?: { id: number; type: string } };
}

/** §41: the Telegram channel for notifications.
 *
 * Off unless TELEGRAM_BOT_TOKEN is set. When on, this process long-polls the bot for messages —
 * no public address or webhook needed, but it means **one backend instance per bot** (two pollers
 * of one bot steal each other's updates).
 *
 * Linking: the CRM gives the user a one-time `t.me/<bot>?start=<code>` link; pressing Start sends
 * the code to the bot, and that is how the chat is tied to the user. Nobody types a chat id, and a
 * chat can only be attached by someone who is signed in to the CRM as that user. */
@Injectable()
export class TelegramService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);
  private readonly token = process.env.TELEGRAM_BOT_TOKEN ?? '';
  private readonly apiUrl = (process.env.TELEGRAM_API_URL ?? 'https://api.telegram.org').replace(/\/+$/, '');
  /** Where "open in CRM" at the end of a message points, if configured. */
  private readonly appUrl = (process.env.APP_URL ?? '').replace(/\/+$/, '');

  private botUsername: string | null = null;
  private stopped = false;
  private pollAbort: AbortController | null = null;
  private offset = 0;

  constructor(private readonly prisma: PrismaService) {}

  get enabled(): boolean {
    return this.token !== '';
  }

  onModuleInit() {
    if (!this.enabled) {
      this.logger.log('Telegram выключен: TELEGRAM_BOT_TOKEN не задан');
      return;
    }
    void this.pollLoop(); // runs for the life of the process; never awaited
  }

  onModuleDestroy() {
    this.stopped = true;
    this.pollAbort?.abort();
  }

  // ------------------------------------------------------------------------------------------
  // What the signed-in user can do

  async getStatus(user: AuthenticatedUser) {
    const me = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { telegramId: true, telegramEvents: true },
    });
    return {
      enabled: this.enabled,
      botUsername: this.botUsername,
      linked: me.telegramId !== null,
      events: me.telegramEvents,
      availableEvents: TELEGRAM_EVENT_GROUPS.map((group) => ({ key: group.key, label: group.label })),
    };
  }

  async createLink(user: AuthenticatedUser) {
    if (!this.enabled) throw new BadRequestException('Telegram-бот не настроен на сервере');
    if (!this.botUsername) throw new BadRequestException('Telegram-бот ещё не отвечает — попробуйте через минуту');

    // base64url: only characters Telegram allows in a start parameter
    const code = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { telegramLinkCode: code, telegramLinkCodeExpiresAt: expiresAt },
    });
    return { deepLink: `https://t.me/${this.botUsername}?start=${code}`, expiresAt };
  }

  async unlink(user: AuthenticatedUser) {
    await this.prisma.user.update({
      where: { id: user.id },
      data: { telegramId: null, telegramLinkCode: null, telegramLinkCodeExpiresAt: null },
    });
    return this.getStatus(user);
  }

  async setEvents(user: AuthenticatedUser, events: string[]) {
    await this.prisma.user.update({ where: { id: user.id }, data: { telegramEvents: [...new Set(events)] } });
    return this.getStatus(user);
  }

  async sendTest(user: AuthenticatedUser) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { telegramId: true } });
    if (!this.enabled || !me.telegramId) throw new BadRequestException('Telegram не подключён');
    const sent = await this.send(user.id, me.telegramId, 'Проверка связи: это тестовое сообщение из CRM.');
    return { sent };
  }

  // ------------------------------------------------------------------------------------------
  // Delivery

  /** Copies an in-CRM notification to Telegram for those of `userIds` who linked a chat and
   * asked for this kind of event. Best-effort and meant to be called without awaiting: a slow or
   * failing Telegram must never hold up, let alone fail, the business action behind it. */
  async deliver(userIds: string[], notification: { type: string; title: string; message: string }): Promise<void> {
    if (!this.enabled || userIds.length === 0) return;
    try {
      const recipients = await this.prisma.user.findMany({
        where: { id: { in: userIds }, status: 'ACTIVE', telegramId: { not: null } },
        select: { id: true, telegramId: true, telegramEvents: true },
      });
      const text = [notification.title, notification.message, this.appUrl ? `${this.appUrl}/notifications` : null]
        .filter(Boolean)
        .join('\n');

      for (const recipient of recipients) {
        if (!recipient.telegramId || !isTelegramEventEnabled(notification.type, recipient.telegramEvents)) continue;
        await this.send(recipient.id, recipient.telegramId, text);
      }
    } catch (err) {
      this.logger.warn(`Не удалось продублировать уведомление ${notification.type} в Telegram: ${String(err)}`);
    }
  }

  private async send(userId: string, chatId: string, text: string): Promise<boolean> {
    try {
      await this.call('sendMessage', { chat_id: chatId, text, disable_web_page_preview: true });
      return true;
    } catch (err) {
      if (err instanceof TelegramApiError && err.code === 403) {
        // The user blocked the bot or deleted the chat: stop trying until they link again.
        await this.prisma.user.updateMany({ where: { id: userId, telegramId: chatId }, data: { telegramId: null } });
        this.logger.log(`Пользователь ${userId} заблокировал бота — Telegram отвязан`);
      } else {
        this.logger.warn(`Telegram не принял сообщение для ${userId}: ${String(err)}`);
      }
      return false;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Talking to the Bot API

  private async call<T>(method: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`${this.apiUrl}/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: signal ?? AbortSignal.timeout(15_000),
    });
    const body = (await response.json().catch(() => null)) as { ok: boolean; result?: T; description?: string; error_code?: number } | null;
    if (!body?.ok) throw new TelegramApiError(body?.error_code ?? response.status, body?.description ?? response.statusText);
    return body.result as T;
  }

  private async pollLoop() {
    while (!this.stopped) {
      try {
        if (!this.botUsername) {
          this.botUsername = (await this.call<{ username: string }>('getMe')).username;
          this.logger.log(`Telegram-бот подключён: @${this.botUsername}`);
        }

        this.pollAbort = new AbortController();
        const timeout = setTimeout(() => this.pollAbort?.abort(), (POLL_SECONDS + 10) * 1000);
        let updates: TelegramUpdate[];
        try {
          updates = await this.call<TelegramUpdate[]>(
            'getUpdates',
            { offset: this.offset, timeout: POLL_SECONDS, allowed_updates: ['message'] },
            this.pollAbort.signal,
          );
        } finally {
          clearTimeout(timeout);
        }

        for (const update of updates) {
          this.offset = update.update_id + 1; // acknowledged on the next getUpdates
          await this.handleUpdate(update).catch((err) => this.logger.warn(`Сообщение боту не обработано: ${String(err)}`));
        }
      } catch (err) {
        if (this.stopped) return;
        if (err instanceof TelegramApiError && (err.code === 401 || err.code === 404)) {
          this.logger.error('Telegram отклонил токен бота (TELEGRAM_BOT_TOKEN) — канал выключен до перезапуска');
          return;
        }
        this.logger.warn(`Telegram недоступен, повтор через ${RETRY_AFTER_ERROR_MS / 1000} с: ${String(err)}`);
        await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_ERROR_MS));
      }
    }
  }

  private async handleUpdate(update: TelegramUpdate) {
    const message = update.message;
    if (!message?.text || message.chat?.type !== 'private') return; // never link a group chat
    const chatId = String(message.chat.id);

    const code = /^\/start\s+(\S+)/.exec(message.text.trim())?.[1];
    if (!code) {
      await this.reply(chatId, 'Это бот уведомлений CRM. Чтобы подключить его, откройте в CRM раздел «Уведомления» и нажмите «Подключить Telegram».');
      return;
    }

    const user = await this.prisma.user.findFirst({
      where: { telegramLinkCode: code, telegramLinkCodeExpiresAt: { gt: new Date() }, status: 'ACTIVE' },
      select: { id: true, fullName: true, telegramEvents: true },
    });
    if (!user) {
      await this.reply(chatId, 'Ссылка устарела или уже использована. Получите новую в CRM: «Уведомления» → «Подключить Telegram».');
      return;
    }

    // One chat belongs to one CRM user: whoever had it before loses it.
    await this.prisma.user.updateMany({ where: { telegramId: chatId, id: { not: user.id } }, data: { telegramId: null } });
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        telegramId: chatId,
        telegramLinkCode: null, // single use
        telegramLinkCodeExpiresAt: null,
        // first time: everything on; a returning user keeps the choices they made before
        telegramEvents: user.telegramEvents.length > 0 ? user.telegramEvents : TELEGRAM_EVENT_KEYS,
      },
    });
    await this.reply(chatId, `Готово, ${user.fullName}! Уведомления CRM теперь будут приходить сюда. Какие именно — настраивается в CRM, в разделе «Уведомления».`);
  }

  private async reply(chatId: string, text: string) {
    await this.call('sendMessage', { chat_id: chatId, text }).catch((err) =>
      this.logger.warn(`Не удалось ответить в Telegram: ${String(err)}`),
    );
  }
}
