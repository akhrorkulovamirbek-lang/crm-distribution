/** §41 "Пользователь может выбирать, какие события дублировать в Telegram". One entry per choice
 * the user sees; `types` are the in-CRM notification types it covers. */
export const TELEGRAM_EVENT_GROUPS = [
  { key: 'approval.new', label: 'Новое согласование', types: ['approval.new'] },
  { key: 'approval.decided', label: 'Согласование одобрено или отклонено', types: ['approval.approved', 'approval.rejected'] },
  { key: 'order.new', label: 'Новый заказ', types: ['order.new'] },
  { key: 'order.status_changed', label: 'Изменение статуса заказа', types: ['order.status_changed'] },
  { key: 'credit_limit', label: 'Кредитный лимит: приближение и превышение', types: ['credit_limit.approaching', 'credit_limit.exceeded'] },
  { key: 'debt.overdue', label: 'Просроченная задолженность', types: ['debt.overdue'] },
  { key: 'weighing.blocked', label: 'Машина ждёт на парковке из-за долга или лимита', types: ['weighing.blocked'] },
] as const;

export const TELEGRAM_EVENT_KEYS: string[] = TELEGRAM_EVENT_GROUPS.map((group) => group.key);

/** Whether a notification of `type` should go to someone who enabled the groups `enabledKeys`. */
export function isTelegramEventEnabled(type: string, enabledKeys: string[]): boolean {
  return TELEGRAM_EVENT_GROUPS.some((group) => enabledKeys.includes(group.key) && (group.types as readonly string[]).includes(type));
}
