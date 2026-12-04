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

const MONEY_UNIT = /^(сум|sum|uzs)$/i;
export const isMoneyBonus = (unit: string) => MONEY_UNIT.test(unit.trim());

/** A bonus amount with its unit: «150 000 сум» for money, «13 т (старый бонус в тоннах)» otherwise. */
export function formatBonus(value: string | number, unit: string, signed = false): string {
  const n = Number(value);
  const sign = signed && n > 0 ? "+" : "";
  if (isMoneyBonus(unit)) return `${sign}${Math.round(n).toLocaleString("ru-RU")} сум`;
  const u = /^(тонна|тонны|тонн|тн)$/i.test(unit.trim()) ? "т" : unit;
  return `${sign}${formatBonusQuantity(n)} ${u}`;
}
