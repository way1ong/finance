import { balanceOn, isUnrecorded, UNRECORDED_CATEGORY_ID } from './balance'
import { indexById, topLevelId, withChildren } from './categories'
import type { IsoDate } from './date'
import { RHYTHMS, type BalanceCheck, type Category, type Household, type Kind, type Transaction } from './model'
import { addMonths, budgetMonthOf, budgetMonthRange, diffMonths, type MonthKey, type MonthStartRule } from './month'
import { ratio } from './percent'
import { fullMonths } from './periods'
import { reserveFor, type ReserveRule } from './reserve'
import { linearTrend, mean, movingAverage, type Trend } from './trend'

/**
 * Тренди (розділи «Відсотки», «Лінія тренду» й «Тренди» у SPEC.md): місячні суми в різних розрізах,
 * лінія тренду, ковзне середнє, зміни до попереднього місяця, до середнього й до того самого місяця торік.
 * Екран лише малює готове: усі числа рахуються тут.
 */

/* ---------- Місяці й період ---------- */

export interface AnalysisMonth {
  month: MonthKey
  from: IsoDate
  to: IsoDate
  /** Повний бюджетний місяць: уже закінчився, і дані є за всі його дні. Лише такі впливають на лінії й зміни. */
  full: boolean
  /** Поточний місяць: він ще триває. */
  current: boolean
}

/** Місяці, за які є дані: від місяця початку обліку до поточного включно. */
export function analysisMonths(start: IsoDate | null, today: IsoDate, monthStarts: readonly MonthStartRule[]): AnalysisMonth[] {
  const current = budgetMonthOf(today, monthStarts)
  const first = start === null || start > today ? current : budgetMonthOf(start, monthStarts)
  const full = new Set(fullMonths(start, today, monthStarts))
  return Array.from({ length: diffMonths(first, current) + 1 }, (_, i) => {
    const month = addMonths(first, i)
    return { month, ...budgetMonthRange(month, monthStarts), full: full.has(month), current: month === current }
  })
}

export const PERIODS = [3, 6, 12, 'all'] as const
export type Period = (typeof PERIODS)[number]
export const DEFAULT_PERIOD: Period = 6

/**
 * З якого місяця починається період: стільки останніх повних місяців і все, що після них (поточний місяць).
 * «Весь час» починається з першого місяця з даними, навіть неповного.
 */
export function periodStart(months: readonly AnalysisMonth[], period: Period): number {
  if (period === 'all') return 0
  let left = period
  for (let i = months.length - 1; i >= 0; i--) {
    if (!months[i]!.full) continue
    if (--left === 0) return i
  }
  // Повних місяців менше, ніж просили: беруться всі, що є, без неповного першого.
  const firstFull = months.findIndex((month) => month.full)
  return firstFull === -1 ? Math.max(0, months.length - 1) : firstFull
}

/** Місяць таблиці, якщо його не вибрано: останній повний, а доки повних немає — поточний. */
export function defaultMonthIndex(months: readonly AnalysisMonth[]): number {
  for (let i = months.length - 1; i >= 0; i--) if (months[i]!.full) return i
  return Math.max(0, months.length - 1)
}

/* ---------- Розрізи ---------- */

export const MEASURES = ['expense', 'income', 'net', 'balance'] as const
export type Measure = (typeof MEASURES)[number]

export const BREAKDOWNS = ['total', 'category', 'rhythm', 'member', 'author'] as const
export type Breakdown = (typeof BREAKDOWNS)[number]
export type Dimension = Exclude<Breakdown, 'total'>
export const DIMENSIONS: readonly Dimension[] = ['category', 'rhythm', 'member', 'author']

/** Вибране для окремого перегляду: один тип (із підтипами), ритм, персонаж або автор. */
export interface Scope {
  by: Dimension
  key: string
}

/** Ключ ряду «усього». */
export const TOTAL_KEY = 'total'
/** Ключ ряду «Спільне»: записи без персонажа. */
export const SHARED_KEY = 'shared'
/** Ключ ряду записів, автор яких невідомий. */
export const NOBODY_KEY = 'nobody'
/** Ключ ряду незареєстрованих транзакцій: окремий у кожному розрізі. */
export const UNRECORDED_KEY = UNRECORDED_CATEGORY_ID
/** Ключ ряду «Інше» на графіку: сума рядів, що не помістилися окремо. */
export const OTHER_KEY = 'other'

export const UNITS = ['money', 'percent'] as const
export type Unit = (typeof UNITS)[number]

export const AVERAGE_WINDOWS = [3, 6] as const
export type AverageWindow = (typeof AVERAGE_WINDOWS)[number]

interface RawSeries {
  key: string
  values: number[]
}

export interface Flows {
  /** Ряди розрізу за спаданням суми (ритм — у своєму сталому порядку); незареєстровані завжди останні. */
  series: RawSeries[]
  /** Сума рядів по місяцях: усе, що входить у вибране. */
  totals: number[]
  /** Усі витрати сім'ї по місяцях: знаменник «частки у витратах». */
  expenses: number[]
  /** Усі надходження по місяцях: знаменник «частки від доходу». */
  incomes: number[]
  /** Чи є в цих місяцях незареєстровані транзакції цього виду: тоді є що ховати. */
  hasUnrecorded: boolean
}

export interface FlowQuery {
  kind: Kind
  breakdown: Breakdown
  scope: Scope | null
  /** Чи рахувати незареєстровані транзакції: окремим рядом і в підсумках місяця. */
  unrecorded: boolean
}

const zeros = (length: number): number[] => Array.from({ length }, () => 0)

function scopeTest(scope: Scope | null, categories: readonly Category[]): (t: Transaction) => boolean {
  if (!scope) return () => true
  switch (scope.by) {
    case 'category': {
      const ids = withChildren(categories, scope.key)
      return (t) => ids.has(t.categoryId)
    }
    case 'rhythm':
      return (t) => t.rhythm === scope.key
    case 'member':
      return (t) => (t.memberId ?? SHARED_KEY) === scope.key
    case 'author':
      return (t) => (t.createdBy ?? NOBODY_KEY) === scope.key
  }
}

/**
 * Суми записів одного виду по місяцях у вибраному розрізі. `entries` — записи разом із незареєстрованими.
 * Незареєстровані не мають ні типу, ні персонажа: без вибраного вони стоять окремим рядом, а у вибране
 * (тип, ритм, персонаж, автор) не входять. Внески до зборів — не записи, тож їх тут немає.
 */
export function monthlyFlows(
  entries: readonly Transaction[],
  categories: readonly Category[],
  months: readonly AnalysisMonth[],
  monthStarts: readonly MonthStartRule[],
  query: FlowQuery,
): Flows {
  const byId = indexById(categories)
  const indexOf = new Map(months.map((item, i) => [item.month, i]))
  const matches = scopeTest(query.scope, categories)
  // Усередині вибраного типу розріз іде за його підтипами; запис на самому типі має його ключ.
  const insideType = query.scope?.by === 'category'
  const keyOf = (t: Transaction): string => {
    switch (query.breakdown) {
      case 'total':
        return TOTAL_KEY
      case 'category':
        return insideType ? t.categoryId : topLevelId(byId, t.categoryId)
      case 'rhythm':
        return t.rhythm
      case 'member':
        return t.memberId ?? SHARED_KEY
      case 'author':
        return t.createdBy ?? NOBODY_KEY
    }
  }

  const sums = new Map<string, number[]>()
  const totals = zeros(months.length)
  const expenses = zeros(months.length)
  const incomes = zeros(months.length)
  let hasUnrecorded = false
  for (const t of entries) {
    if (t.deleted) continue
    const i = indexOf.get(budgetMonthOf(t.date, monthStarts))
    if (i === undefined) continue
    const hidden = isUnrecorded(t)
    if (hidden) {
      if (t.kind === query.kind && !query.scope) hasUnrecorded = true
      if (!query.unrecorded) continue
    }
    if (t.kind === 'income') incomes[i]! += t.baseAmount
    else expenses[i]! += t.baseAmount
    if (t.kind !== query.kind) continue
    if (query.scope && (hidden || !matches(t))) continue
    const key = hidden ? UNRECORDED_KEY : keyOf(t)
    let values = sums.get(key)
    if (!values) sums.set(key, (values = zeros(months.length)))
    values[i]! += t.baseAmount
    totals[i]! += t.baseAmount
  }

  const whole = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)
  const rhythmOrder = new Map<string, number>(RHYTHMS.map((rhythm, i) => [rhythm, i]))
  const series = [...sums]
    .map(([key, values]) => ({ key, values }))
    .sort((a, b) => {
      if ((a.key === UNRECORDED_KEY) !== (b.key === UNRECORDED_KEY)) return a.key === UNRECORDED_KEY ? 1 : -1
      if (query.breakdown === 'rhythm') return (rhythmOrder.get(a.key) ?? 9) - (rhythmOrder.get(b.key) ?? 9)
      return whole(b.values) - whole(a.values) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    })
  return { series, totals, expenses, incomes, hasUnrecorded }
}

/* ---------- Зміни ---------- */

export interface Delta {
  /** З чим порівнюємо; `null` — даних немає. */
  base: number | null
  /** Різниця: поточне − база. */
  diff: number | null
  /** Різниця як частка бази; `null`, якщо бази немає або вона нульова: показується «—». */
  share: number | null
}

const NO_DELTA: Delta = { base: null, diff: null, share: null }

/**
 * Зміна відносно бази: (поточне − база) ÷ база. Для від'ємної бази (чистий потік, залишок у мінусі)
 * ділиться на її модуль, щоб знак відсотка збігався зі знаком зміни.
 */
export function deltaTo(current: number, base: number | null): Delta {
  if (base === null) return NO_DELTA
  const diff = current - base
  return { base, diff, share: ratio(diff, Math.abs(base)) }
}

export interface Changes {
  /** До попереднього місяця. */
  toPrevious: Delta
  /** До середнього за 3 або 6 попередніх місяців. */
  toAverage: Delta
  /** До того самого місяця торік. */
  toLastYear: Delta
}

/**
 * Зміни місяця `index`. Порівнюються лише повні місяці: для місяця, що ще триває, і там,
 * де попередніх повних місяців бракує, даних немає.
 */
export function monthChanges(
  values: readonly number[],
  months: readonly AnalysisMonth[],
  index: number,
  window: AverageWindow,
): Changes {
  const fullAt = (i: number) => i >= 0 && i < months.length && months[i]!.full
  if (!fullAt(index)) return { toPrevious: NO_DELTA, toAverage: NO_DELTA, toLastYear: NO_DELTA }
  const current = values[index]!
  let average: number | null = null
  if (fullAt(index - window)) {
    // Повні місяці йдуть підряд: якщо найдавніший у вікні повний, то й решта теж.
    average = mean(values.slice(index - window, index))
  }
  return {
    toPrevious: deltaTo(current, fullAt(index - 1) ? values[index - 1]! : null),
    toAverage: deltaTo(current, average),
    toLastYear: deltaTo(current, fullAt(index - 12) ? values[index - 12]! : null),
  }
}

/* ---------- Лінії ---------- */

export interface Lines {
  /** Лінія тренду за повними місяцями періоду; `null`, якщо їх менше трьох або якогось значення немає. */
  trend: Trend | null
  /** Значення лінії тренду по місяцях періоду; `null` — у неповному місяці або коли лінії немає. */
  line: (number | null)[]
  /** Ковзне середнє за 3 місяці по повних місяцях періоду; `null` — у неповному місяці. */
  average: (number | null)[]
}

/** Лінія тренду й ковзне середнє періоду: рахуються лише за повними місяцями. */
export function linesOf(values: readonly (number | null)[], months: readonly AnalysisMonth[]): Lines {
  const at: number[] = []
  months.forEach((month, i) => {
    if (month.full) at.push(i)
  })
  const full = at.map((i) => values[i] ?? null)
  const line: (number | null)[] = months.map(() => null)
  const average: (number | null)[] = months.map(() => null)
  if (full.some((value) => value === null)) return { trend: null, line, average }
  const known = full as number[]
  const trend = linearTrend(known)
  const smooth = movingAverage(known)
  at.forEach((i, k) => {
    average[i] = smooth[k]!
    if (trend) line[i] = trend.line[k]!
  })
  return { trend, line, average }
}

/* ---------- Надходження й витрати: графік і таблиця ---------- */

export interface TableRow {
  /** Сума вибраного місяця. */
  amount: number
  changes: Changes
  /** Частка у витратах місяця: сума ÷ усі витрати; для надходжень не рахується. */
  expenseShare: number | null
  /** Частка від доходу: сума ÷ усі надходження місяця. */
  incomeShare: number | null
  /** Частка в показаному цілому (структура місяця): сума ÷ сума всіх рядів. */
  ofTotal: number | null
}

export interface ViewSeries extends Lines {
  key: string
  /** Місце ряду в сталому порядку сім'ї за весь час: за ним ряд отримує свій колір у будь-якому перегляді. */
  rank: number
  /** Значення по місяцях періоду в одиницях графіка: сума або частка (`null`, якщо частки немає). */
  values: (number | null)[]
  /** Суми по місяцях періоду у валюті, якими б не були одиниці графіка. */
  amounts: number[]
  /** Тренд у валюті за повними місяцями періоду: для підпису в таблиці. */
  moneyTrend: Trend | null
  row: TableRow
}

/** Від чого рахується відсоток на графіку. */
export type PercentOf =
  /** Від усіх витрат місяця: структура витрат. */
  | 'expenses'
  /** Від усіх надходжень місяця. */
  | 'incomes'

export interface FlowView {
  /** Місяці періоду. */
  months: AnalysisMonth[]
  /** Вибраний місяць таблиці: індекс у `months`. */
  selected: number
  /** Скільки повних місяців у періоді: з трьох є лінія тренду. */
  fullCount: number
  /** Усі ряди розрізу в порядку «найбільші за весь час зверху»; незареєстровані останні. */
  series: ViewSeries[]
  /** Сума рядів. */
  total: ViewSeries
  /** Ряди, що на графіку показуються окремо; решта складена в `other`. */
  shown: ViewSeries[]
  /** «Інше»: сума рядів, що не помістилися на графіку; `null`, якщо помістилися всі. */
  other: ViewSeries | null
  hasUnrecorded: boolean
  /** Одиниці графіка: відсотки стають валютою там, де відсоток не має змісту. */
  unit: Unit
  /** Від чого рахувався б відсоток; `null` — перемикача «валюта / %» тут немає. */
  percentOf: PercentOf | null
  /** У відсотках ряди разом завжди дають 100%: лінії тренду для суми тоді немає. */
  wholeIsFlat: boolean
}

export interface FlowViewQuery extends FlowQuery {
  period: Period
  unit: Unit
  window: AverageWindow
  /** Вибраний місяць; якщо його немає в періоді — береться типовий. */
  month?: MonthKey | null
  /** Скільки рядів показувати на графіку окремо. */
  top?: number
}

/** Скільки рядів графік показує окремо; решта складається в «Інше». */
export const TOP_SERIES = 6

/**
 * Від чого рахується відсоток: частини (розріз або вибране) — від усіх витрат чи надходжень місяця,
 * тобто це структура; усі витрати разом — від надходжень місяця. Усі надходження разом — це завжди 100%,
 * тож відсотка там немає.
 */
export function percentBase(kind: Kind, breakdown: Breakdown, scope: Scope | null): PercentOf | null {
  const parts = breakdown !== 'total' || scope !== null
  if (kind === 'expense') return parts ? 'expenses' : 'incomes'
  return parts ? 'incomes' : null
}

export function buildFlowView(
  entries: readonly Transaction[],
  categories: readonly Category[],
  all: readonly AnalysisMonth[],
  monthStarts: readonly MonthStartRule[],
  query: FlowViewQuery,
): FlowView {
  const flows = monthlyFlows(entries, categories, all, monthStarts, query)
  // Сталий порядок сім'ї: той самий тип має те саме місце і в загальному перегляді, і в перегляді персонажа.
  const insideType = query.scope?.by === 'category' && query.breakdown === 'category'
  const family =
    query.scope && !insideType
      ? monthlyFlows(entries, categories, all, monthStarts, { ...query, scope: null, unrecorded: false })
      : flows
  const rankOf = new Map(family.series.map((item, i) => [item.key, i]))

  const start = periodStart(all, query.period)
  const months = all.slice(start)
  const picked = query.month ? months.findIndex((item) => item.month === query.month) : -1
  const selected = picked === -1 ? defaultMonthIndex(months) : picked
  const at = start + selected

  const percentOf = percentBase(query.kind, query.breakdown, query.scope)
  const unit: Unit = query.unit === 'percent' && percentOf ? 'percent' : 'money'
  const whole = percentOf === 'incomes' ? flows.incomes : flows.expenses
  const sumAt = flows.totals[at]!

  const build = (key: string, values: readonly number[], rank: number): ViewSeries => {
    const amounts = values.slice(start)
    const shown = unit === 'percent' ? amounts.map((value, i) => ratio(value, whole[start + i]!)) : amounts
    return {
      key,
      rank,
      values: shown,
      amounts,
      ...linesOf(shown, months),
      moneyTrend: linesOf(amounts, months).trend,
      row: {
        amount: values[at]!,
        changes: monthChanges(values, all, at, query.window),
        expenseShare: query.kind === 'expense' ? ratio(values[at]!, flows.expenses[at]!) : null,
        incomeShare: ratio(values[at]!, flows.incomes[at]!),
        ofTotal: ratio(values[at]!, sumAt),
      },
    }
  }

  const series = flows.series.map((item) => build(item.key, item.values, rankOf.get(item.key) ?? family.series.length))
  const total = build(TOTAL_KEY, flows.totals, -1)

  // На графіку окремо стоять найбільші ряди й незареєстровані; решта складається в «Інше».
  const top = query.top ?? TOP_SERIES
  const regular = series.filter((item) => item.key !== UNRECORDED_KEY)
  const hidden = series.filter((item) => item.key === UNRECORDED_KEY)
  const rest = regular.length > top + 1 ? regular.slice(top) : []
  const shown = [...(rest.length ? regular.slice(0, top) : regular), ...hidden]
  let other: ViewSeries | null = null
  if (rest.length) {
    const folded = zeros(all.length)
    for (const item of flows.series) {
      if (rest.some((entry) => entry.key === item.key)) item.values.forEach((value, i) => (folded[i]! += value))
    }
    other = build(OTHER_KEY, folded, Number.MAX_SAFE_INTEGER)
  }

  return {
    months,
    selected,
    fullCount: months.filter((item) => item.full).length,
    series,
    total,
    shown,
    other,
    hasUnrecorded: flows.hasUnrecorded,
    unit,
    percentOf,
    wholeIsFlat: unit === 'percent' && query.scope === null && query.breakdown !== 'total',
  }
}

/* ---------- Чистий потік ---------- */

export interface LineView extends Lines {
  months: AnalysisMonth[]
  selected: number
  fullCount: number
  /** Значення по місяцях періоду в одиницях графіка. */
  values: (number | null)[]
  /** Те саме у валюті. */
  amounts: number[]
  moneyTrend: Trend | null
  unit: Unit
  row: {
    amount: number
    changes: Changes
    /** Норма заощадження: чистий потік ÷ надходження місяця. Для залишку не рахується. */
    rate: number | null
  }
}

export interface LineViewQuery {
  period: Period
  window: AverageWindow
  month?: MonthKey | null
}

function lineView(
  all: readonly AnalysisMonth[],
  values: readonly number[],
  rates: readonly (number | null)[] | null,
  unit: Unit,
  query: LineViewQuery,
): LineView {
  const start = periodStart(all, query.period)
  const months = all.slice(start)
  const picked = query.month ? months.findIndex((item) => item.month === query.month) : -1
  const selected = picked === -1 ? defaultMonthIndex(months) : picked
  const at = start + selected
  const amounts = values.slice(start)
  const shown = unit === 'percent' && rates ? rates.slice(start) : amounts
  return {
    months,
    selected,
    fullCount: months.filter((item) => item.full).length,
    values: shown,
    amounts,
    ...linesOf(shown, months),
    moneyTrend: linesOf(amounts, months).trend,
    unit: unit === 'percent' && rates ? 'percent' : 'money',
    row: { amount: values[at]!, changes: monthChanges(values, all, at, query.window), rate: rates ? rates[at]! : null },
  }
}

/**
 * Чистий потік по місяцях: надходження − витрати, разом із незареєстрованими, якщо їх не сховано.
 * У відсотках це норма заощадження: чистий потік ÷ надходження місяця.
 */
export function buildNetView(
  entries: readonly Transaction[],
  categories: readonly Category[],
  all: readonly AnalysisMonth[],
  monthStarts: readonly MonthStartRule[],
  query: LineViewQuery & { unit: Unit; unrecorded: boolean },
): LineView & { hasUnrecorded: boolean; incomes: number[]; expenses: number[] } {
  const base = { breakdown: 'total' as const, scope: null, unrecorded: query.unrecorded }
  const expense = monthlyFlows(entries, categories, all, monthStarts, { ...base, kind: 'expense' })
  const income = monthlyFlows(entries, categories, all, monthStarts, { ...base, kind: 'income' })
  const net = all.map((_, i) => income.incomes[i]! - expense.expenses[i]!)
  const rates = net.map((value, i) => ratio(value, income.incomes[i]!))
  const start = periodStart(all, query.period)
  return {
    ...lineView(all, net, rates, query.unit, query),
    hasUnrecorded: expense.hasUnrecorded || income.hasUnrecorded,
    incomes: income.incomes.slice(start),
    expenses: expense.expenses.slice(start),
  }
}

/* ---------- Залишок ---------- */

/**
 * Залишок на кінець кожного місяця (у поточному — на сьогодні) і рівень резервного фонду.
 * Незареєстровані тут не ховаються: залишок спирається на звірки.
 */
export function buildBalanceView(
  household: Household,
  transactions: readonly Transaction[],
  checks: readonly BalanceCheck[],
  reserveFund: readonly ReserveRule[],
  all: readonly AnalysisMonth[],
  today: IsoDate,
  query: LineViewQuery,
): LineView & { reserve: number[] } {
  const balances = all.map((month) => balanceOn(household, transactions, checks, month.current ? today : month.to))
  const start = periodStart(all, query.period)
  return {
    ...lineView(all, balances, null, 'money', query),
    reserve: all.slice(start).map((month) => reserveFor(month.month, reserveFund)),
  }
}
