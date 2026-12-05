/** Місяць у форматі `YYYY-MM`: ключ обліку без часу й часового поясу. */
export type MonthKey = string

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/

export function isMonthKey(value: string): value is MonthKey {
  return MONTH_RE.test(value)
}

/** Місяць за місцевим часом телефона. */
export function monthKeyOf(date: Date): MonthKey {
  const y = date.getFullYear()
  const m = date.getMonth() + 1
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`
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
