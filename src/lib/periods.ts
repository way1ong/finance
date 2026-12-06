import type { IsoDate } from './date'
import type { Household, Transaction } from './model'
import { addMonths, budgetMonthOf, budgetMonthStart, diffMonths, type MonthKey, type MonthStartRule } from './month'

/**
 * Повні бюджетні місяці: ті, що вже закінчились і за які є всі дані. Лише з них рахуються
 * середні для прогнозу, лінії тренду й поради; поточний неповний місяць на них не впливає.
 */

/** День, з якого є дані: дата початку обліку, а без неї — дата найпершого запису. */
export function dataStart(household: Pick<Household, 'openingDate'>, transactions: readonly Pick<Transaction, 'date' | 'deleted'>[]): IsoDate | null {
  if (household.openingDate) return household.openingDate
  let first: IsoDate | null = null
  for (const t of transactions) if (!t.deleted && (first === null || t.date < first)) first = t.date
  return first
}

/** Повні місяці за зростанням: почалися не раніше за `start` і закінчилися до `today`. */
export function fullMonths(start: IsoDate | null, today: IsoDate, monthStarts: readonly MonthStartRule[]): MonthKey[] {
  if (start === null) return []
  let first = budgetMonthOf(start, monthStarts)
  if (budgetMonthStart(first, monthStarts) < start) first = addMonths(first, 1)
  const count = diffMonths(first, budgetMonthOf(today, monthStarts))
  return count > 0 ? Array.from({ length: count }, (_, i) => addMonths(first, i)) : []
}

/** Місяці підряд, починаючи з `first`. */
export function monthsFrom(first: MonthKey, count: number): MonthKey[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => addMonths(first, i))
}
