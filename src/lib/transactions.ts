import { indexById, topLevelId, withChildren } from './categories'
import type { IsoDate } from './date'
import type { Category, Household, Kind, Rhythm, Transaction } from './model'
import { ratio } from './percent'

/**
 * Підсумки записів. Усі суми рахуються в базовій валюті з поля `baseAmount`;
 * видалені записи ніде не враховуються.
 */

export interface Totals {
  income: number
  expense: number
  /** Чистий потік: надходження − витрати. */
  net: number
}

export function totals(list: readonly Transaction[]): Totals {
  let income = 0
  let expense = 0
  for (const t of list) {
    if (t.deleted) continue
    if (t.kind === 'income') income += t.baseAmount
    else expense += t.baseAmount
  }
  return { income, expense, net: income - expense }
}

/** Записи з датою в межах `from…to` включно. */
export function inRange(list: readonly Transaction[], from: IsoDate, to: IsoDate): Transaction[] {
  return list.filter((t) => !t.deleted && t.date >= from && t.date <= to)
}

/**
 * Залишок: `openingBalance` + усі надходження − усі витрати від `openingDate` до `today`.
 * Записи з майбутньою датою в залишок не входять.
 */
export function balanceOn(
  household: Pick<Household, 'openingBalance' | 'openingDate'>,
  list: readonly Transaction[],
  today: IsoDate,
): number {
  let balance = household.openingBalance
  for (const t of list) {
    if (t.deleted || t.date > today) continue
    if (household.openingDate && t.date < household.openingDate) continue
    balance += t.kind === 'income' ? t.baseAmount : -t.baseAmount
  }
  return balance
}

export interface DayGroup {
  date: IsoDate
  items: Transaction[]
  /** Чистий потік дня. */
  net: number
}

/** Список за днями: найновіші дні зверху, у межах дня — останні внесені зверху. */
export function groupByDay(list: readonly Transaction[]): DayGroup[] {
  const days = new Map<IsoDate, Transaction[]>()
  for (const t of list) {
    if (t.deleted) continue
    const day = days.get(t.date)
    if (day) day.push(t)
    else days.set(t.date, [t])
  }
  return [...days]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([date, items]) => ({
      date,
      items: items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)),
      net: totals(items).net,
    }))
}

export interface Filter {
  kind?: Kind
  /** Тип разом із його підтипами. */
  categoryId?: string
  rhythm?: Rhythm
  /** `{ id: null }` — лише «Спільне». */
  member?: { id: string | null }
  /** Пошук за приміткою (і назвою типу, якщо передано `labelOf`). */
  text?: string
}

export function isFilterActive(filter: Filter): boolean {
  return Boolean(filter.kind || filter.categoryId || filter.rhythm || filter.member || filter.text?.trim())
}

export function filterTransactions(
  list: readonly Transaction[],
  filter: Filter,
  categories: readonly Category[],
  labelOf?: (categoryId: string) => string,
): Transaction[] {
  const ids = filter.categoryId ? withChildren(categories, filter.categoryId) : null
  const needle = filter.text?.trim().toLocaleLowerCase() ?? ''
  return list.filter((t) => {
    if (t.deleted) return false
    if (filter.kind && t.kind !== filter.kind) return false
    if (ids && !ids.has(t.categoryId)) return false
    if (filter.rhythm && t.rhythm !== filter.rhythm) return false
    if (filter.member && t.memberId !== filter.member.id) return false
    if (needle) {
      const haystack = `${t.note} ${labelOf ? labelOf(t.categoryId) : ''}`.toLocaleLowerCase()
      if (!haystack.includes(needle)) return false
    }
    return true
  })
}

export interface CategoryTotal {
  /** Тип верхнього рівня; суми підтипів згорнуті в нього. */
  categoryId: string
  amount: number
  /** Частка в усіх витратах (або надходженнях) періоду. */
  share: number | null
  /** Розбивка за підтипами; запис на самому типі має його `categoryId`. */
  parts: { categoryId: string; amount: number }[]
}

/** Суми за типами верхнього рівня, найбільші зверху. */
export function totalsByCategory(
  list: readonly Transaction[],
  categories: readonly Category[],
  kind: Kind,
): CategoryTotal[] {
  const byId = indexById(categories)
  const groups = new Map<string, Map<string, number>>()
  let whole = 0
  for (const t of list) {
    if (t.deleted || t.kind !== kind) continue
    whole += t.baseAmount
    const top = topLevelId(byId, t.categoryId)
    const parts = groups.get(top) ?? new Map<string, number>()
    parts.set(t.categoryId, (parts.get(t.categoryId) ?? 0) + t.baseAmount)
    groups.set(top, parts)
  }
  return [...groups]
    .map(([categoryId, parts]) => {
      const amount = [...parts.values()].reduce((a, b) => a + b, 0)
      return {
        categoryId,
        amount,
        share: ratio(amount, whole),
        parts: [...parts].map(([id, sum]) => ({ categoryId: id, amount: sum })).sort((a, b) => b.amount - a.amount),
      }
    })
    .sort((a, b) => b.amount - a.amount || (a.categoryId < b.categoryId ? -1 : 1))
}

export interface MemberTotal {
  /** `null` — «Спільне». */
  memberId: string | null
  income: number
  expense: number
  /** Частка у витратах періоду. */
  expenseShare: number | null
  /** Частка в надходженнях періоду. */
  incomeShare: number | null
}

/** Надходження й витрати кожного персонажа за період; найбільші витрати зверху. */
export function totalsByMember(list: readonly Transaction[]): MemberTotal[] {
  const groups = new Map<string | null, { income: number; expense: number }>()
  const whole = totals(list)
  for (const t of list) {
    if (t.deleted) continue
    const g = groups.get(t.memberId) ?? { income: 0, expense: 0 }
    if (t.kind === 'income') g.income += t.baseAmount
    else g.expense += t.baseAmount
    groups.set(t.memberId, g)
  }
  return [...groups]
    .map(([memberId, g]) => ({
      memberId,
      ...g,
      expenseShare: ratio(g.expense, whole.expense),
      incomeShare: ratio(g.income, whole.income),
    }))
    .sort((a, b) => b.expense - a.expense || b.income - a.income)
}

/** Типи, що вживалися останніми: спершу найсвіжіший запис. Для підказок у формі. */
export function recentCategoryIds(list: readonly Transaction[], kind: Kind, limit: number): string[] {
  const sorted = list
    .filter((t) => !t.deleted && t.kind === kind)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
  const out: string[] = []
  for (const t of sorted) {
    if (!out.includes(t.categoryId)) out.push(t.categoryId)
    if (out.length >= limit) break
  }
  return out
}

/** Типи й персонажі, на які посилається хоч один запис (для правила «прибрати чи архівувати»). */
export function usedIds(list: readonly Transaction[]): { categories: Set<string>; members: Set<string> } {
  const categories = new Set<string>()
  const members = new Set<string>()
  for (const t of list) {
    if (t.deleted) continue
    categories.add(t.categoryId)
    if (t.memberId) members.add(t.memberId)
  }
  return { categories, members }
}
