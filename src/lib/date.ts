/**
 * Календарні дати `YYYY-MM-DD` без часу й часового поясу.
 * Арифметика йде через UTC, тому перехід на літній час на неї не впливає.
 */
export type IsoDate = string

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const pad = (n: number, len = 2) => String(n).padStart(len, '0')

export function toIso(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Чи рядок є справжньою датою календаря (не `2026-02-30`). */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string') return false
  const m = ISO_RE.exec(value)
  if (!m) return false
  const month = Number(m[2])
  const day = Number(m[3])
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(Number(m[1]), month)
}

export function parseIso(iso: IsoDate): { year: number; month: number; day: number } {
  const m = ISO_RE.exec(iso)
  if (!m || !isIsoDate(iso)) throw new RangeError(`invalid date: ${iso}`)
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }
}

/** Дата за місцевим часом телефона. */
export function isoOf(date: Date): IsoDate {
  return toIso(date.getFullYear(), date.getMonth() + 1, date.getDate())
}

function toUtc(iso: IsoDate): number {
  const { year, month, day } = parseIso(iso)
  return Date.UTC(year, month - 1, day)
}

function fromUtc(ms: number): IsoDate {
  const d = new Date(ms)
  return toIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}

const DAY_MS = 86_400_000

export function addDays(iso: IsoDate, days: number): IsoDate {
  return fromUtc(toUtc(iso) + days * DAY_MS)
}

/** Скільки днів від `from` до `to`; від'ємне, якщо `to` раніше. */
export function diffDays(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS)
}

/** День тижня: 0 — неділя, 6 — субота. */
export function weekdayOf(iso: IsoDate): number {
  return new Date(toUtc(iso)).getUTCDay()
}

/** Об'єкт `Date` опівдні за місцевим часом: лише для показу через `Intl`. */
export function toLocalDate(iso: IsoDate): Date {
  const { year, month, day } = parseIso(iso)
  return new Date(year, month - 1, day, 12)
}

/** Найближча до `date` дата в межах `from…to` включно. */
export function clampDate(date: IsoDate, from: IsoDate, to: IsoDate): IsoDate {
  return date < from ? from : date > to ? to : date
}
