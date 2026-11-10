import type { BonusOperationType } from "./api-client";

export const BONUS_TYPE_LABELS: Record<BonusOperationType, string> = {
  ACCRUAL: "Начисление",
  USE: "Использование",
  ADJUSTMENT: "Корректировка",
  WRITE_OFF: "Списание",
  EXPIRATION: "Истечение",
};

/** Bonuses are quantities in a unit (тонна, сум…), up to 3 decimals — never money-formatted. */
export function formatBonusQuantity(value: string | number): string {
  return Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 3 });
}

export function formatSignedBonusQuantity(value: string | number): string {
  const n = Number(value);
  return `${n > 0 ? "+" : ""}${formatBonusQuantity(n)}`;
}
