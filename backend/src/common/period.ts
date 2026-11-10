import { BadRequestException } from '@nestjs/common';

/** "Сегодня", "за месяц" and report periods are calendar days where the business operates, not
 * in the server's zone (a container usually runs in UTC — an order placed at 02:00 Tashkent time
 * would otherwise land on the previous day). */
export const BUSINESS_TIME_ZONE = process.env.BUSINESS_TIME_ZONE ?? 'Asia/Tashkent';

const DAY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const PARTS_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD of the given instant in the business time zone. */
export function dayKey(instant: Date): string {
  return DAY_FORMAT.format(instant);
}

function zoneOffsetMs(instant: Date): number {
  const parts = PARTS_FORMAT.formatToParts(instant);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wallClockAsUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
  return wallClockAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant at which the calendar day `day` (YYYY-MM-DD) starts in the business time zone. */
export function startOfDay(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  const utcMidnight = Date.UTC(year, month - 1, date);
  return new Date(utcMidnight - zoneOffsetMs(new Date(utcMidnight)));
}

export function endOfDay(day: string): Date {
  return new Date(startOfDay(day).getTime() + DAY_MS - 1);
}

export function addDays(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + delta)).toISOString().slice(0, 10);
}

export function firstDayOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export interface Period {
  /** inclusive calendar days, YYYY-MM-DD */
  fromDay: string;
  toDay: string;
  from: Date;
  to: Date;
}

/** Report period from `?from=&to=`. Defaults to the current month to date. */
export function parsePeriod(from: string | undefined, to: string | undefined, now = new Date()): Period {
  const today = dayKey(now);
  const fromDay = from || firstDayOfMonth(today);
  const toDay = to || today;

  for (const day of [fromDay, toDay]) {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && addDays(day, 0) === day;
    if (!valid) throw new BadRequestException(`Некорректная дата: ${day} (нужно ГГГГ-ММ-ДД)`);
  }
  if (fromDay > toDay) throw new BadRequestException('Начало периода позже его конца');

  return { fromDay, toDay, from: startOfDay(fromDay), to: endOfDay(toDay) };
}

/** Every calendar day of the period, in order — so a chart shows days without sales as zero. */
export function daysOf(period: Period): string[] {
  const days: string[] = [];
  for (let day = period.fromDay; day <= period.toDay; day = addDays(day, 1)) days.push(day);
  return days;
}

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('ru-RU', {
  timeZone: BUSINESS_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const DATE_FORMAT = new Intl.DateTimeFormat('ru-RU', {
  timeZone: BUSINESS_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** "08.10.2026, 19:50" in the business time zone — for cells in exported files. */
export function formatDateTime(instant: Date | null | undefined): string {
  return instant ? DATE_TIME_FORMAT.format(instant) : '';
}

export function formatDate(instant: Date | null | undefined): string {
  return instant ? DATE_FORMAT.format(instant) : '';
}
