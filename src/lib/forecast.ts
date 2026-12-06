import { balanceOn, unrecordedEntries } from './balance'
import { isVariableExpense, topLevelLimits } from './budgets'
import { indexById, topLevelId } from './categories'
import type { IsoDate } from './date'
import { goalsMonth, type GoalState } from './goals'
import type { BalanceCheck, Budget, Category, Household, Transaction } from './model'
import { budgetMonthOf, budgetMonthRange, type MonthKey, type MonthStartRule } from './month'
import { dataStart, fullMonths, monthsFrom } from './periods'
import { openOccurrences, type PlanContext, type PlanIndex } from './plan'
import { freeBalance, reserveFor, reserveShortfall, type ReserveRule } from './reserve'
import { setAsideAtEnd } from './setAside'

/**
 * Прогноз залишку по місяцях (розділ «Прогноз» у SPEC.md).
 * Поточний місяць — це залишок на сьогодні, ще не сплачені планові платежі й решта змінних витрат.
 * Майбутній місяць — планові надходження, усі планові платежі й звичні змінні витрати.
 * Майбутня витрата збору стоїть у місяці дати збору; внески до зборів залишку не змінюють
 * і зменшують лише вільний залишок.
 */

/** Скільки місяців у прогнозі разом із поточним. */
export const FORECAST_MONTHS = 12
/** За скільки останніх повних місяців береться середнє змінних витрат. */
export const AVERAGE_MONTHS = 3

export interface ForecastInput {
  household: Household
  monthStarts: readonly MonthStartRule[]
  reserveFund: readonly ReserveRule[]
  /** Справжні записи; видалені пропускаються. */
  transactions: readonly Transaction[]
  checks: readonly BalanceCheck[]
  categories: readonly Category[]
  budgets: readonly Budget[]
  index: PlanIndex
  ctx: PlanContext
  /** Стани зборів на сьогодні; без них прогноз рахується так, ніби зборів немає. */
  goals?: readonly GoalState[]
  today: IsoDate
  months?: number
}

export interface ForecastMonth {
  month: MonthKey
  from: IsoDate
  to: IsoDate
  isCurrent: boolean
  /** Залишок, з якого місяць починається; для поточного місяця — залишок на сьогодні. */
  startBalance: number
  /** Надходження, що ще очікуються: планові й уже внесені з майбутньою датою. */
  income: number
  /**
   * Планові й періодичні платежі, що ще не сплачені, майбутні витрати зборів
   * і вже внесені незмінні витрати з майбутньою датою.
   */
  planned: number
  /** Змінні витрати, що ще очікуються. */
  variable: number
  endBalance: number
  /** Резервний фонд, чинний для місяця. */
  reserve: number
  /** На скільки залишок на кінець місяця менший за резервний фонд; 0 — фонд цілий. */
  shortfall: number
  /** Майбутні витрати зборів цього місяця; уже входять у `planned`. */
  goalPurchases: number
  /** Відкладено на періодичні платежі на кінець місяця, якщо все сплачувати вчасно. */
  setAside: number
  /** Відкладено у зборах на кінець місяця, якщо щомісяця відкладати мінімум. */
  goalsSaved: number
  /** Вільний залишок на кінець місяця: залишок без резервного фонду й відкладеного. */
  free: number
}

/** Звідки взято змінні витрати майбутніх місяців. */
export type VariableBasis =
  /** Середнє за останні повні місяці. */
  | 'average'
  /** Повних місяців ще немає: узято ліміти. */
  | 'limits'
  /** Немає ні повних місяців, ні лімітів: змінні витрати в прогнозі дорівнюють нулю. */
  | 'none'

export interface Forecast {
  /** Залишок на сьогодні. */
  balance: number
  months: ForecastMonth[]
  basis: VariableBasis
  /** Повні місяці, з яких узято середнє. */
  basisMonths: MonthKey[]
  /** Звичні змінні витрати місяця за типами верхнього рівня, найбільші зверху. */
  variableBase: { categoryId: string; amount: number }[]
  /** Їх сума: стільки змінних витрат прогноз кладе на майбутній місяць. */
  variableTotal: number
  /** Перший місяць, де залишок на кінець менший за резервний фонд. */
  firstShortfall: ForecastMonth | null
  /** Перший місяць, де залишок на кінець від'ємний. */
  firstNegative: ForecastMonth | null
}

const addTo = (map: Map<string, number>, key: string, amount: number) => map.set(key, (map.get(key) ?? 0) + amount)

/**
 * Середні змінні витрати за типами верхнього рівня за останні повні місяці (не більше трьох).
 * Незареєстровані витрати — окремий умовний тип. Тип без витрат у якомусь із місяців має там нуль.
 */
export function variableAverages(
  entries: readonly Transaction[],
  categories: readonly Category[],
  months: readonly MonthKey[],
  monthStarts: readonly MonthStartRule[],
): Map<string, number> {
  const out = new Map<string, number>()
  if (!months.length) return out
  const byId = indexById(categories)
  const from = budgetMonthRange(months[0]!, monthStarts).from
  const to = budgetMonthRange(months[months.length - 1]!, monthStarts).to
  for (const t of entries) {
    if (isVariableExpense(t) && t.date >= from && t.date <= to) addTo(out, topLevelId(byId, t.categoryId), t.baseAmount)
  }
  for (const [id, sum] of out) out.set(id, Math.round(sum / months.length))
  return out
}

export function forecast(input: ForecastInput): Forecast {
  const { household, monthStarts, transactions, checks, categories, index, ctx, today } = input
  const current = budgetMonthOf(today, monthStarts)
  const months = monthsFrom(current, input.months ?? FORECAST_MONTHS)
  const ranges = new Map(months.map((month) => [month, budgetMonthRange(month, monthStarts)]))
  const last = ranges.get(months[months.length - 1]!)!
  const byId = indexById(categories)
  const counted = (t: Transaction) => !t.deleted && !(household.openingDate && t.date < household.openingDate)

  // Звичні змінні витрати: середнє за останні повні місяці, а доки їх немає — ліміти.
  const entries = [...transactions.filter((t) => !t.deleted), ...unrecordedEntries(household, transactions, checks)]
  const basisMonths = fullMonths(dataStart(household, transactions), today, monthStarts).slice(-AVERAGE_MONTHS)
  const averages = variableAverages(entries, categories, basisMonths, monthStarts)
  const baseFor = (month: MonthKey) => (basisMonths.length ? averages : topLevelLimits(input.budgets, categories, month))

  // Що вже відомо про кожен місяць: змінні витрати за типами й записи з майбутньою датою, яких ще немає в залишку.
  const spent = new Map<MonthKey, Map<string, number>>()
  const known = new Map<MonthKey, { income: number; fixed: number; variable: Map<string, number> }>()
  for (const month of months) {
    spent.set(month, new Map())
    known.set(month, { income: 0, fixed: 0, variable: new Map() })
  }
  for (const t of entries) {
    if (!counted(t) || t.date < ranges.get(current)!.from || t.date > last.to) continue
    const month = budgetMonthOf(t.date, monthStarts)
    const top = topLevelId(byId, t.categoryId)
    if (isVariableExpense(t)) addTo(spent.get(month)!, top, t.baseAmount)
    if (t.date <= today) continue
    const ahead = known.get(month)!
    if (t.kind === 'income') ahead.income += t.baseAmount
    else if (isVariableExpense(t)) addTo(ahead.variable, top, t.baseAmount)
    else ahead.fixed += t.baseAmount
  }

  // Планові платежі й надходження, що ще чекають оплати. Прострочені з минулих місяців лягають на поточний.
  const planned = new Map(months.map((month) => [month, { income: 0, expense: 0 }]))
  for (const occurrence of openOccurrences(index, ctx, last.to, today)) {
    const month = occurrence.date < ranges.get(current)!.from ? current : budgetMonthOf(occurrence.date, monthStarts)
    const sums = planned.get(month)
    if (!sums) continue
    if (occurrence.item.kind === 'income') sums.income += occurrence.baseAmount ?? 0
    else sums.expense += occurrence.baseAmount ?? 0
  }

  const balance = balanceOn(household, transactions, checks, today)
  let running = balance
  const rows: ForecastMonth[] = months.map((month) => {
    const ahead = known.get(month)!
    const done = spent.get(month)!
    // По кожному типу: звичне мінус уже витрачене, але не менше нуля; плюс уже внесене наперед.
    let variable = 0
    for (const [categoryId, usual] of baseFor(month)) variable += Math.max(0, usual - (done.get(categoryId) ?? 0))
    for (const amount of ahead.variable.values()) variable += amount
    const sums = planned.get(month)!
    const goals = goalsMonth(input.goals ?? [], current, month)
    const income = sums.income + ahead.income
    const fixed = sums.expense + ahead.fixed + goals.purchases
    const startBalance = running
    running = startBalance + income - fixed - variable
    const reserve = reserveFor(month, input.reserveFund)
    const setAside = setAsideAtEnd(index, ctx, month, today)
    const range = ranges.get(month)!
    return {
      month,
      from: range.from,
      to: range.to,
      isCurrent: month === current,
      startBalance,
      income,
      planned: fixed,
      variable,
      endBalance: running,
      reserve,
      shortfall: reserveShortfall(running, reserve),
      goalPurchases: goals.purchases,
      setAside,
      goalsSaved: goals.savedAtEnd,
      free: freeBalance(running, reserve, setAside + goals.savedAtEnd),
    }
  })

  const next = months[1] ?? current
  const variableBase = [...baseFor(next)]
    .filter(([, amount]) => amount > 0)
    .map(([categoryId, amount]) => ({ categoryId, amount }))
    .sort((a, b) => b.amount - a.amount || (a.categoryId < b.categoryId ? -1 : 1))
  return {
    balance,
    months: rows,
    basis: basisMonths.length ? 'average' : variableBase.length ? 'limits' : 'none',
    basisMonths,
    variableBase,
    variableTotal: variableBase.reduce((sum, line) => sum + line.amount, 0),
    firstShortfall: rows.find((row) => row.shortfall > 0) ?? null,
    firstNegative: rows.find((row) => row.endBalance < 0) ?? null,
  }
}
