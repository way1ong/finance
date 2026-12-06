import type { IsoDate } from './date'
import {
  HOUSEHOLD_ID,
  occurrenceId,
  budgetId,
  type BalanceCheck,
  type Budget,
  type Goal,
  type GoalEntry,
  type Household,
  type Occurrence,
  type PlanItem,
  type Rate,
  type Schedule,
  type Transaction,
} from './model'
import { FIRST_MONTH } from './month'
import type { PlanContext } from './plan'

/** Заготовки записів для тестів розрахунків. У застосунок цей файл не потрапляє. */

let counter = 0

const sync = (id: string, at = '2026-01-01T08:00:00.000Z') => ({
  id,
  rev: `rev-${id}`,
  baseRev: null,
  createdAt: at,
  updatedAt: at,
  createdBy: 'adam',
  updatedBy: 'adam',
  deleted: false,
})

export const monthly = (anchorDate: IsoDate, over: Partial<Schedule> = {}): Schedule => ({
  unit: 'month',
  every: 1,
  anchorDate,
  weekendShift: 'none',
  ...over,
})

export type PlanItemOver = Partial<Omit<PlanItem, 'amounts'>> & { amount?: number; amounts?: PlanItem['amounts'] }

export function planItem(id: string, over: PlanItemOver = {}): PlanItem {
  const { amount = 1000, ...rest } = over
  return {
    ...sync(id),
    name: id,
    kind: 'expense',
    categoryId: 'preset.expense.housing.rent',
    rhythm: 'fixed',
    memberId: null,
    currency: 'HUF',
    amounts: [{ fromMonth: FIRST_MONTH, amount }],
    schedule: monthly('2026-01-10'),
    startDate: null,
    endDate: null,
    setAside: false,
    remindDays: 3,
    active: true,
    loan: null,
    ...rest,
  }
}

export function exception(planItemId: string, dueDate: IsoDate, over: Partial<Occurrence> = {}): Occurrence {
  return { ...sync(occurrenceId(planItemId, dueDate)), planItemId, dueDate, date: null, skipped: false, amount: null, ...over }
}

export function budget(categoryId: string, amounts: Budget['amounts'], over: Partial<Budget> = {}): Budget {
  return { ...sync(budgetId(categoryId)), categoryId, amounts, ...over }
}

export function tx(over: Partial<Transaction> = {}): Transaction {
  const date = over.date ?? '2026-12-05'
  return {
    ...sync(`t${++counter}`, `${date}T08:00:00.000Z`),
    date,
    kind: 'expense',
    amount: 1000,
    currency: 'HUF',
    baseAmount: over.amount ?? 1000,
    categoryId: 'preset.expense.food',
    rhythm: 'variable',
    memberId: null,
    note: '',
    planItemId: null,
    dueDate: null,
    goalId: null,
    ...over,
  }
}

/** Запис, яким сплачено раз планового платежу. */
export function payment(item: PlanItem, dueDate: IsoDate, over: Partial<Transaction> = {}): Transaction {
  return tx({
    date: dueDate,
    kind: item.kind,
    amount: item.amounts[0]!.amount,
    categoryId: item.categoryId,
    rhythm: item.rhythm,
    planItemId: item.id,
    dueDate,
    ...over,
  })
}

export function goal(id: string, over: Partial<Goal> = {}): Goal {
  return {
    ...sync(id),
    name: id,
    emoji: '✈️',
    targetAmount: 600_000,
    targetDate: '2027-06-10',
    categoryId: 'preset.expense.leisure',
    memberId: null,
    closedDate: null,
    ...over,
  }
}

/** Внесок до збору (додатна сума) або повернення з нього (від'ємна). */
export function goalEntry(goalId: string, date: IsoDate, amount: number, over: Partial<GoalEntry> = {}): GoalEntry {
  return { ...sync(`e${++counter}`, `${date}T09:00:00.000Z`), goalId, date, amount, note: '', ...over }
}

export function check(date: IsoDate, amount: number, over: Partial<BalanceCheck> = {}): BalanceCheck {
  return { ...sync(`c-${date}`, `${date}T22:00:00.000Z`), date, amount, note: '', ...over }
}

export function household(over: Partial<Household> = {}): Household {
  return {
    ...sync(HOUSEHOLD_ID),
    baseCurrency: 'HUF',
    currencies: ['HUF'],
    openingBalance: 0,
    openingDate: null,
    monthStarts: [{ fromMonth: FIRST_MONTH, day: 1 }],
    reserveFund: [],
    ...over,
  }
}

export function rate(currency: string, fromDate: IsoDate, value: string): Rate {
  return { ...sync(`r-${currency}-${fromDate}`), currency, fromDate, rate: value }
}

/** Бюджетний місяць із першого числа, лише базова валюта. */
export const plainContext: PlanContext = {
  monthStarts: [{ fromMonth: FIRST_MONTH, day: 1 }],
  rates: [],
  baseCurrency: 'HUF',
}
