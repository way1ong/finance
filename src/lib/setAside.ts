import { addDays, type IsoDate } from './date'
import type { PlanItem } from './model'
import { addMonths, budgetMonthOf, budgetMonthRange, diffMonths, type MonthKey } from './month'
import { isOpen, nextOpen, occurrencesOf, openOf, type PlanContext, type PlanIndex, type PlanOccurrence } from './plan'
import { canSetAside, periodMonths } from './schedule'

/**
 * Відкладено на платежі: до періодичного платежу із сумою A та періодом P місяців, до якого
 * лишилось m повних місяців, має бути відкладено A × (P − m) ÷ P. Після сплати відлік
 * починається знову. Рахується само, без дій користувача, і віднімається від вільного залишку.
 */

/** Скільки має бути відкладено; у межах від нуля до всієї суми, округлено до мінімальної одиниці. */
export function setAsideFor(amount: number, period: number, monthsLeft: number): number {
  if (!(amount > 0) || !(period > 0)) return 0
  const left = Math.min(Math.max(monthsLeft, 0), period)
  return Math.round((amount * (period - left)) / period)
}

export interface SetAsideLine {
  item: PlanItem
  /** Період платежу в місяцях. */
  period: number
  /** Найближчий раз, що ще чекає оплати. */
  next: PlanOccurrence | null
  /** Місячна частка найближчого разу в базовій валюті: сума ÷ період. */
  share: number
  /** Скільки вже має бути відкладено, у базовій валюті. */
  amount: number
}

/**
 * Відкладене по кожному періодичному платежу з увімкненим `setAside`.
 * Місяці рахуються бюджетні: m — скільки їх від поточного до місяця платежу, тож частка додається
 * на початку кожного бюджетного місяця, а в місяці платежу відкладено всю суму.
 * Прострочений раз лишається відкладеним повністю, доки його не сплатять або не пропустять.
 */
export function setAsideLines(index: PlanIndex, ctx: PlanContext, today: IsoDate): SetAsideLine[] {
  const current = budgetMonthOf(today, ctx.monthStarts)
  const lines: SetAsideLine[] = []
  for (const item of index.items) {
    if (!item.active || !item.setAside || !canSetAside(item.kind, item.schedule)) continue
    const period = periodMonths(item.schedule)
    if (!period) continue
    // Відкладати починають за `period` місяців до дати: далі дивитися нема чого.
    const horizon = budgetMonthRange(addMonths(current, period - 1), ctx.monthStarts).to
    let amount = 0
    for (const occurrence of openOf(item, index, ctx, horizon, today)) {
      const left = diffMonths(current, budgetMonthOf(occurrence.date, ctx.monthStarts))
      amount += setAsideFor(occurrence.baseAmount ?? 0, period, left)
    }
    const next = nextOpen(item, index, ctx, today)
    lines.push({ item, period, next, share: next ? Math.round((next.baseAmount ?? 0) / period) : 0, amount })
  }
  return lines.sort((a, b) => {
    const left = a.next?.date ?? '9999-12-31'
    const right = b.next?.date ?? '9999-12-31'
    return left !== right ? (left < right ? -1 : 1) : a.item.name.localeCompare(b.item.name)
  })
}

/** Сума відкладеного на всі платежі. */
export function setAsideTotal(lines: readonly SetAsideLine[]): number {
  return lines.reduce((sum, line) => sum + line.amount, 0)
}

/**
 * Скільки буде відкладено на платежі на кінець бюджетного місяця `month`, поточного чи майбутнього,
 * якщо все, що чекає оплати до кінця цього місяця, сплатять вчасно. Для прогнозу вільного залишку.
 */
export function setAsideAtEnd(index: PlanIndex, ctx: PlanContext, month: MonthKey, today: IsoDate): number {
  const from = addDays(budgetMonthRange(month, ctx.monthStarts).to, 1)
  let total = 0
  for (const item of index.items) {
    if (!item.active || !item.setAside || !canSetAside(item.kind, item.schedule)) continue
    const period = periodMonths(item.schedule)
    if (!period) continue
    const to = budgetMonthRange(addMonths(month, period - 1), ctx.monthStarts).to
    if (to < from) continue
    for (const occurrence of occurrencesOf(item, index, ctx, from, to, today)) {
      if (!isOpen(occurrence)) continue
      const left = diffMonths(month, budgetMonthOf(occurrence.date, ctx.monthStarts))
      total += setAsideFor(occurrence.baseAmount ?? 0, period, left)
    }
  }
  return total
}
