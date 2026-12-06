import { amountFor, latestAmount, type AmountRule } from './amounts'
import { buildTree, indexById, topLevelId, withChildren } from './categories'
import { diffDays, type IsoDate } from './date'
import type { Budget, Category, Transaction } from './model'
import { budgetMonthRange, type MonthKey, type MonthStartRule } from './month'
import { ratio } from './percent'

/**
 * Ліміти: скільки щонайбільше планують витратити за бюджетний місяць на змінні витрати типу.
 * Факт — це витрати з ритмом «змінні» в цьому типі та його підтипах; планові й разові платежі
 * в ліміт не входять.
 */

/** Ліміт для місяця; 0 — ліміту немає. До першого правила ліміту ще не було. */
export function limitFor(budget: { amounts: readonly AmountRule[] }, month: MonthKey): number {
  return amountFor(budget.amounts, month, 'none')
}

/** Чи тип має ліміт: він діє в місяці `month` або вже призначений на пізніші місяці. */
export function hasLimit(budget: { amounts: readonly AmountRule[]; deleted?: boolean }, month: MonthKey): boolean {
  return !budget.deleted && (limitFor(budget, month) > 0 || latestAmount(budget.amounts) > 0)
}

/** Чи запис входить у ліміт: змінна витрата. */
export const isVariableExpense = (t: Pick<Transaction, 'deleted' | 'kind' | 'rhythm'>) =>
  !t.deleted && t.kind === 'expense' && t.rhythm === 'variable'

/** Змінні витрати типу разом із підтипами за дні `from…to`, у базовій валюті. */
export function variableSpent(
  entries: readonly Transaction[],
  categories: readonly Category[],
  categoryId: string,
  from: IsoDate,
  to: IsoDate,
): number {
  const ids = withChildren(categories, categoryId)
  let sum = 0
  for (const t of entries) {
    if (isVariableExpense(t) && t.date >= from && t.date <= to && ids.has(t.categoryId)) sum += t.baseAmount
  }
  return sum
}

export interface BudgetLine {
  categoryId: string
  /** Ліміт місяця. */
  limit: number
  /** Змінні витрати місяця в цьому типі. */
  spent: number
  /** Скільки лишилось; від'ємне — ліміт перевищено. */
  left: number
  /** Витрачена частка ліміту. */
  used: number | null
}

/** План і факт по кожному типу, що має ліміт у цьому місяці; у порядку списку типів. */
export function budgetLines(
  budgets: readonly Budget[],
  categories: readonly Category[],
  entries: readonly Transaction[],
  month: MonthKey,
  range: { from: IsoDate; to: IsoDate },
): BudgetLine[] {
  const order = new Map<string, number>()
  for (const node of buildTree(categories, 'expense', { includeArchived: true })) {
    order.set(node.category.id, order.size)
    for (const child of node.children) order.set(child.id, order.size)
  }
  const lines: BudgetLine[] = []
  for (const budget of budgets) {
    const limit = budget.deleted ? 0 : limitFor(budget, month)
    if (limit <= 0 || !order.has(budget.categoryId)) continue
    const spent = variableSpent(entries, categories, budget.categoryId, range.from, range.to)
    lines.push({ categoryId: budget.categoryId, limit, spent, left: limit - spent, used: ratio(spent, limit) })
  }
  return lines.sort((a, b) => order.get(a.categoryId)! - order.get(b.categoryId)!)
}

/**
 * Ліміти за типами верхнього рівня: власний ліміт типу, а без нього — сума лімітів його підтипів.
 * З них прогноз бере змінні витрати, доки ще немає жодного повного місяця.
 */
export function topLevelLimits(budgets: readonly Budget[], categories: readonly Category[], month: MonthKey): Map<string, number> {
  const byId = indexById(categories.filter((c) => !c.deleted))
  const own = new Map<string, number>()
  const fromChildren = new Map<string, number>()
  for (const budget of budgets) {
    const limit = budget.deleted ? 0 : limitFor(budget, month)
    const category = byId.get(budget.categoryId)
    if (limit <= 0 || !category || category.kind !== 'expense') continue
    const top = topLevelId(byId, category.id)
    if (top === category.id) own.set(top, limit)
    else fromChildren.set(top, (fromChildren.get(top) ?? 0) + limit)
  }
  return new Map([...fromChildren, ...own])
}

/**
 * Середні змінні витрати типу разом із підтипами за повні місяці `months`: підказка, який ліміт поставити.
 * `null`, якщо повних місяців ще немає.
 */
export function averageSpent(
  entries: readonly Transaction[],
  categories: readonly Category[],
  categoryId: string,
  months: readonly MonthKey[],
  monthStarts: readonly MonthStartRule[],
): number | null {
  if (!months.length) return null
  let sum = 0
  for (const month of months) {
    const range = budgetMonthRange(month, monthStarts)
    sum += variableSpent(entries, categories, categoryId, range.from, range.to)
  }
  return Math.round(sum / months.length)
}

/** Частка бюджетного місяця, що вже минула на кінець дня `today`: від 0 до 1. */
export function monthProgress(today: IsoDate, range: { from: IsoDate; to: IsoDate }): number {
  if (today < range.from) return 0
  if (today >= range.to) return 1
  return (diffDays(range.from, today) + 1) / (diffDays(range.from, range.to) + 1)
}
