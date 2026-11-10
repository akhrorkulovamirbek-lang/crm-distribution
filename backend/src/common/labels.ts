/** Russian names for enum values, for anything a person reads outside the app's own screens
 * (exported files, report tables). */

export const ORDER_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Черновик',
  PENDING_APPROVAL: 'На согласовании',
  CONFIRMED: 'Подтверждён',
  READY_TO_SHIP: 'Готов к отгрузке',
  PARTIALLY_SHIPPED: 'Частично отгружен',
  CLOSED: 'Закрыт',
  CANCELLED: 'Отменён',
  REJECTED: 'Отклонён',
};

export const CLIENT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Активный',
  TEMPORARILY_INACTIVE: 'Временно не работает',
  BLOCKED: 'Заблокирован',
  ARCHIVED: 'Архивный',
};

export const ACTIVE_ARCHIVED_LABELS: Record<string, string> = {
  ACTIVE: 'Активен',
  ARCHIVED: 'В архиве',
};

export const STOCK_MOVEMENT_LABELS: Record<string, string> = {
  INITIAL: 'Начальный остаток',
  RECEIPT: 'Приход',
  SHIPMENT: 'Отгрузка',
  ADJUSTMENT: 'Корректировка',
  WRITE_OFF: 'Списание',
};

export const APPROVAL_TYPE_LABELS: Record<string, string> = {
  CREDIT_LIMIT_EXCEEDED: 'Превышение кредитного лимита',
  ORDER_EDIT: 'Изменение подтверждённого заказа',
  ORDER_CANCEL: 'Отмена подтверждённого заказа',
  BONUS_ADJUSTMENT: 'Изменение бонуса',
  DEBT_ADJUSTMENT: 'Корректировка задолженности',
  OTHER: 'Другое',
};

export const APPROVAL_STATUS_LABELS: Record<string, string> = {
  PENDING: 'На рассмотрении',
  APPROVED: 'Одобрено',
  REJECTED: 'Отклонено',
};

export const BONUS_TYPE_LABELS: Record<string, string> = {
  ACCRUAL: 'Начисление',
  USE: 'Использование',
  ADJUSTMENT: 'Корректировка',
  WRITE_OFF: 'Списание',
  EXPIRATION: 'Истечение',
};

export function label(labels: Record<string, string>, value: string): string {
  return labels[value] ?? value;
}
