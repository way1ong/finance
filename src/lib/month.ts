import { addDays, isoOf, parseIso, toIso, type IsoDate } from './date'

/** Місяць у форматі `YYYY-MM`: ключ обліку без часу й часового поясу. */
export type MonthKey = string

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/

export function isMonthKey(value: unknown): value is MonthKey {
  return typeof value === 'string' && MONTH_RE.test(value)
}

/** Календарний місяць за місцевим часом телефона. */
export function monthKeyOf(date: Date): MonthKey {
  return isoOf(date).slice(0, 7)
}

export function parseMonthKey(key: MonthKey): { year: number; month: number } {
  const match = MONTH_RE.exec(key)
  if (!match) throw new RangeError(`invalid month key: ${key}`)
  return { year: Number(match[1]), month: Number(match[2]) }
}

export function addMonths(key: MonthKey, delta: number): MonthKey {
  const { year, month } = parseMonthKey(key)
  const index = year * 12 + (month - 1) + delta
  const y = Math.floor(index / 12)
  const m = index - y * 12 + 1
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`
}

/** Скільки місяців від `from` до `to`. */
export function diffMonths(from: MonthKey, to: MonthKey): number {
  const a = parseMonthKey(from)
  const b = parseMonthKey(to)
  return (b.year - a.year) * 12 + (b.month - a.month)
}

/* ---------- Бюджетний місяць ---------- */

/**
 * Правило початку бюджетного місяця: з місяця `fromMonth` бюджетний місяць
 * починається числа `day`. Зміна діє з вибраного місяця вперед, минулі місяці
 * лишаються такими, якими були.
 */
export interface MonthStartRule {
  fromMonth: MonthKey
  day: number
}

export const MONTH_START_MIN = 1
/** Не більше 28, щоб день був у кожному місяці. */
export const MONTH_START_MAX = 28
/** Умовний «найперший» місяць: правило з нього діє на всю історію. */
export const FIRST_MONTH: MonthKey = '1970-01'

export const DEFAULT_MONTH_STARTS: readonly MonthStartRule[] = [{ fromMonth: FIRST_MONTH, day: 1 }]

function isValidDay(day: unknown): day is number {
  return typeof day === 'number' && Number.isInteger(day) && day >= MONTH_START_MIN && day <= MONTH_START_MAX
}

/** Впорядковує правила й відкидає неправильні; порожній список означає «з першого числа». */
export function normalizeMonthStarts(rules: readonly MonthStartRule[] | undefined | null): MonthStartRule[] {
  const byMonth = new Map<MonthKey, number>()
  for (const rule of rules ?? []) {
    if (rule && isMonthKey(rule.fromMonth) && isValidDay(rule.day)) byMonth.set(rule.fromMonth, rule.day)
  }
  const sorted = [...byMonth].sort(([a], [b]) => (a < b ? -1 : 1)).map(([fromMonth, day]) => ({ fromMonth, day }))
  // Однакові дні поспіль — це одне правило.
  const compact = sorted.filter((rule, i) => i === 0 || sorted[i - 1]!.day !== rule.day)
  return compact.length ? compact : DEFAULT_MONTH_STARTS.map((r) => ({ ...r }))
}

/** День початку для місяця: останнє правило, що вже діє; до першого правила діє воно ж. */
export function startDayFor(month: MonthKey, rules: readonly MonthStartRule[]): number {
  let day = rules[0]?.day ?? 1
  for (const rule of rules) {
    if (rule.fromMonth <= month) day = rule.day
    else break
  }
  return day
}

/**
 * Перший день бюджетного місяця.
 * День 1–15: місяць названо за місяцем початку (10-те: «грудень» = 10 грудня – 9 січня).
 * День 16–28: за місяцем, на який припадає більша частина (25-те: «грудень» = 25 листопада – 24 грудня).
 */
export function budgetMonthStart(month: MonthKey, rules: readonly MonthStartRule[]): IsoDate {
  const day = startDayFor(month, rules)
  const { year, month: m } = parseMonthKey(day <= 15 ? month : addMonths(month, -1))
  return toIso(year, m, day)
}

/** Межі бюджетного місяця включно: від його початку до дня перед початком наступного. */
export function budgetMonthRange(month: MonthKey, rules: readonly MonthStartRule[]): { from: IsoDate; to: IsoDate } {
  return {
    from: budgetMonthStart(month, rules),
    to: addDays(budgetMonthStart(addMonths(month, 1), rules), -1),
  }
}

/** Бюджетний місяць, до якого належить дата. */
export function budgetMonthOf(date: IsoDate, rules: readonly MonthStartRule[]): MonthKey {
  const { year, month } = parseIso(date)
  const calendar = toIso(year, month, 1).slice(0, 7)
  // Початки місяців ідуть за зростанням, тому перший знайдений згори — потрібний.
  for (const candidate of [addMonths(calendar, 1), calendar]) {
    if (budgetMonthStart(candidate, rules) <= date) return candidate
  }
  return addMonths(calendar, -1)
}

/**
 * Нове правило з місяця `fromMonth`: пізніші правила замінюються, раніші лишаються.
 * `fromMonth: null` означає «для всієї історії».
 */
export function setMonthStart(
  rules: readonly MonthStartRule[],
  fromMonth: MonthKey | null,
  day: number,
): MonthStartRule[] {
  if (!isValidDay(day)) throw new RangeError(`month start day must be ${MONTH_START_MIN}..${MONTH_START_MAX}`)
  if (fromMonth === null) return [{ fromMonth: FIRST_MONTH, day }]
  if (!isMonthKey(fromMonth)) throw new RangeError(`invalid month key: ${fromMonth}`)
  const earlier = normalizeMonthStarts(rules).filter((r) => r.fromMonth < fromMonth)
  if (!earlier.length) return [{ fromMonth: FIRST_MONTH, day }]
  return normalizeMonthStarts([...earlier, { fromMonth, day }])
}
