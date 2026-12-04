/** Number and date formatting shared by the dashboard and the reports. */

export function formatMoney(value: number): string {
  return value.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
}

/** Quantities: up to 3 decimals (тонны), no trailing zeros. */
export function formatQuantity(value: number): string {
  return value.toLocaleString("ru-RU", { maximumFractionDigits: 3 });
}

/** Big sums for chart labels and cards: 102,9 млн / 735 тыс. */
export function formatCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млрд`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн`;
  if (abs >= 10_000) return `${(value / 1_000).toLocaleString("ru-RU", { maximumFractionDigits: 0 })} тыс.`;
  return formatMoney(value);
}

/** "2026-10-08" -> "08.10.2026" without going through a Date (no time-zone shift). */
export function formatDay(day: string): string {
  return day.slice(0, 10).split("-").reverse().join(".");
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Russian plural: plural(3, ["клиент", "клиента", "клиентов"]) → "3 клиента". */
export function plural(count: number, forms: [string, string, string]): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const form = mod10 === 1 && mod100 !== 11 ? forms[0] : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? forms[1] : forms[2];
  return `${count.toLocaleString("ru-RU")} ${form}`;
}

const WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const MONTHS_GENITIVE = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

/** "2026-10-08" → "Чт". Parsed as plain calendar parts, so no time zone can shift the day. */
export function weekdayOf(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()];
}

/** "2026-10-08" → "8 октября". */
export function longDay(day: string): string {
  const [, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS_GENITIVE[month - 1]}`;
}

/** «тонна», «тонн», «тн» → «т», so units read the same everywhere; other units stay as typed. */
export function unitShort(unit: string | null | undefined): string {
  const u = (unit ?? "").trim();
  return /^(тонна|тонны|тонн|тн|t|ton|tonne)$/i.test(u) ? "т" : u;
}

/** Uzbek numbers read in groups: «911941774» / «998911941774» → «+998 91 194 17 74»; anything else stays as typed. */
export function formatPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  const local = d.length === 12 && d.startsWith("998") ? d.slice(3) : d.length === 9 ? d : null;
  if (!local) return phone;
  return `+998 ${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5, 7)} ${local.slice(7)}`;
}
