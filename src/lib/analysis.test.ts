import { describe, expect, it } from 'vitest'
import {
  analysisMonths,
  buildBalanceView,
  buildFlowView,
  buildNetView,
  defaultMonthIndex,
  deltaTo,
  linesOf,
  monthChanges,
  monthlyFlows,
  NOBODY_KEY,
  OTHER_KEY,
  percentBase,
  periodStart,
  SHARED_KEY,
  TOTAL_KEY,
  UNRECORDED_KEY,
  type AnalysisMonth,
  type FlowViewQuery,
} from './analysis'
import { unrecordedEntries } from './balance'
import { seedCategories } from './categories'
import type { Transaction } from './model'
import { FIRST_MONTH } from './month'
import { formatPercent } from './percent'
import { check, household, tx } from './testkit'

const rules = [{ fromMonth: FIRST_MONTH, day: 1 }]
const categories = seedCategories()
const FOOD = 'preset.expense.food'
const GROCERIES = 'preset.expense.food.groceries'
const CAFE = 'preset.expense.food.cafe'
const RENT = 'preset.expense.housing.rent'
const HOUSING = 'preset.expense.housing'
const LEISURE = 'preset.expense.leisure'
const SALARY = 'preset.income.salary'

/** Облік із 1 січня 2026, сьогодні 10 червня: січень–травень повні, червень триває. */
const today = '2026-06-10'
const months = analysisMonths('2026-01-01', today, rules)
const keys = (list: readonly AnalysisMonth[]) => list.map((item) => item.month)

const expense = (date: string, amount: number, over: Partial<Transaction> = {}) => tx({ date, amount, ...over })
const income = (date: string, amount: number, over: Partial<Transaction> = {}) =>
  tx({ date, amount, kind: 'income', categoryId: SALARY, rhythm: 'fixed', ...over })

describe('місяці аналізу', () => {
  it('ідуть від початку обліку до поточного; повні — ті, що вже закінчились', () => {
    expect(keys(months)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'])
    expect(months.map((item) => item.full)).toEqual([true, true, true, true, true, false])
    expect(months.map((item) => item.current)).toEqual([false, false, false, false, false, true])
    expect(months[0]).toMatchObject({ from: '2026-01-01', to: '2026-01-31' })
  })

  it('місяць, у якому облік почався посередині, неповний', () => {
    const list = analysisMonths('2026-01-15', today, rules)
    expect(list.map((item) => item.full)).toEqual([false, true, true, true, true, false])
  })

  it('без даних є лише поточний місяць', () => {
    expect(keys(analysisMonths(null, today, rules))).toEqual(['2026-06'])
    expect(keys(analysisMonths('2026-07-01', today, rules))).toEqual(['2026-06'])
  })

  it('бюджетний місяць із 10 числа: червень триває з 10 червня', () => {
    const tenth = [{ fromMonth: FIRST_MONTH, day: 10 }]
    const list = analysisMonths('2026-03-10', '2026-06-10', tenth)
    expect(keys(list)).toEqual(['2026-03', '2026-04', '2026-05', '2026-06'])
    expect(list[0]).toMatchObject({ from: '2026-03-10', to: '2026-04-09', full: true })
    expect(list[3]).toMatchObject({ from: '2026-06-10', to: '2026-07-09', full: false, current: true })
  })
})

describe('період', () => {
  it('це стільки останніх повних місяців і поточний', () => {
    expect(keys(months.slice(periodStart(months, 3)))).toEqual(['2026-03', '2026-04', '2026-05', '2026-06'])
    expect(keys(months.slice(periodStart(months, 6)))).toEqual(keys(months))
    expect(keys(months.slice(periodStart(months, 12)))).toEqual(keys(months))
    expect(periodStart(months, 'all')).toBe(0)
  })

  it('неповний перший місяць входить лише у «весь час»', () => {
    const list = analysisMonths('2026-01-15', today, rules)
    expect(periodStart(list, 'all')).toBe(0)
    expect(periodStart(list, 12)).toBe(1)
    expect(periodStart(list, 3)).toBe(2)
  })

  it('без повних місяців період — це поточний місяць', () => {
    const list = analysisMonths('2026-06-03', today, rules)
    expect(periodStart(list, 3)).toBe(0)
    expect(defaultMonthIndex(list)).toBe(0)
  })

  it('типовий місяць таблиці — останній повний', () => {
    expect(defaultMonthIndex(months)).toBe(4)
  })
})

describe('місячні суми в розрізах', () => {
  const adam = 'adam'
  const eve = 'eve'
  const entries = [
    expense('2026-01-05', 100, { categoryId: GROCERIES, memberId: adam }),
    expense('2026-01-20', 40, { categoryId: CAFE, memberId: eve, createdBy: eve }),
    expense('2026-01-25', 10, { categoryId: FOOD }),
    expense('2026-01-03', 500, { categoryId: RENT, rhythm: 'fixed' }),
    expense('2026-02-03', 500, { categoryId: RENT, rhythm: 'fixed' }),
    expense('2026-02-14', 70, { categoryId: LEISURE, rhythm: 'oneoff', memberId: eve, createdBy: null }),
    income('2026-01-10', 2000, { memberId: adam }),
    income('2026-02-10', 1000, { memberId: adam }),
    expense('2026-02-20', 999, { deleted: true }),
    expense('2025-12-31', 999),
    expense('2026-07-01', 999),
  ]
  const flows = (query: Partial<Parameters<typeof monthlyFlows>[4]>) =>
    monthlyFlows(entries, categories, months, rules, { kind: 'expense', breakdown: 'total', scope: null, unrecorded: true, ...query })
  const pick = (result: ReturnType<typeof flows>, key: string) => result.series.find((item) => item.key === key)?.values.slice(0, 2)

  it('усього: видалені записи й записи поза місяцями не рахуються', () => {
    const result = flows({})
    expect(result.series.map((item) => item.key)).toEqual([TOTAL_KEY])
    expect(result.totals).toEqual([650, 570, 0, 0, 0, 0])
    expect(result.expenses).toEqual([650, 570, 0, 0, 0, 0])
    expect(result.incomes).toEqual([2000, 1000, 0, 0, 0, 0])
    expect(result.hasUnrecorded).toBe(false)
  })

  it('за типами: підтипи згорнуті у свій тип, найбільші зверху', () => {
    const result = flows({ breakdown: 'category' })
    expect(result.series.map((item) => item.key)).toEqual([HOUSING, FOOD, LEISURE])
    expect(pick(result, HOUSING)).toEqual([500, 500])
    expect(pick(result, FOOD)).toEqual([150, 0])
    expect(pick(result, LEISURE)).toEqual([0, 70])
  })

  it('усередині типу розріз іде за підтипами, а запис на самому типі має його ключ', () => {
    const result = flows({ breakdown: 'category', scope: { by: 'category', key: FOOD } })
    expect(result.series.map((item) => item.key)).toEqual([GROCERIES, CAFE, FOOD])
    expect(result.totals.slice(0, 2)).toEqual([150, 0])
    // Знаменники часток лишаються сімейними.
    expect(result.expenses.slice(0, 2)).toEqual([650, 570])
  })

  it('за ритмом: порядок сталий, а не за сумою', () => {
    const result = flows({ breakdown: 'rhythm' })
    expect(result.series.map((item) => item.key)).toEqual(['fixed', 'variable', 'oneoff'])
    expect(pick(result, 'variable')).toEqual([150, 0])
  })

  it('за персонажем: записи без персонажа — «Спільне»', () => {
    const result = flows({ breakdown: 'member' })
    expect(result.series.map((item) => item.key)).toEqual([SHARED_KEY, eve, adam])
    expect(pick(result, SHARED_KEY)).toEqual([510, 500])
    expect(pick(result, eve)).toEqual([40, 70])
    expect(pick(result, adam)).toEqual([100, 0])
  })

  it('за тим, хто вніс: автор — не те саме, що персонаж', () => {
    const result = flows({ breakdown: 'author' })
    expect(pick(result, 'adam')).toEqual([610, 500])
    expect(pick(result, eve)).toEqual([40, 0])
    expect(pick(result, NOBODY_KEY)).toEqual([0, 70])
  })

  it('вибраний персонаж, ритм чи автор звужують суму, а не знаменники', () => {
    expect(flows({ scope: { by: 'member', key: eve } }).totals.slice(0, 2)).toEqual([40, 70])
    expect(flows({ scope: { by: 'member', key: SHARED_KEY } }).totals.slice(0, 2)).toEqual([510, 500])
    expect(flows({ scope: { by: 'rhythm', key: 'fixed' } }).totals.slice(0, 2)).toEqual([500, 500])
    expect(flows({ scope: { by: 'author', key: NOBODY_KEY } }).totals.slice(0, 2)).toEqual([0, 70])
    const scoped = flows({ scope: { by: 'member', key: eve }, breakdown: 'category' })
    expect(scoped.series.map((item) => item.key)).toEqual([LEISURE, FOOD])
    expect(scoped.expenses.slice(0, 2)).toEqual([650, 570])
  })

  it('надходження рахуються окремо від витрат', () => {
    const result = flows({ kind: 'income', breakdown: 'category' })
    expect(result.series.map((item) => item.key)).toEqual([SALARY])
    expect(result.totals.slice(0, 2)).toEqual([2000, 1000])
  })

  it('бюджетний місяць із 10 числа: запис 5 лютого належить січню', () => {
    const tenth = [{ fromMonth: FIRST_MONTH, day: 10 }]
    const list = analysisMonths('2026-01-10', '2026-03-15', tenth)
    const result = monthlyFlows([expense('2026-02-05', 30), expense('2026-02-10', 7)], categories, list, tenth, {
      kind: 'expense',
      breakdown: 'total',
      scope: null,
      unrecorded: true,
    })
    expect(keys(list)).toEqual(['2026-01', '2026-02', '2026-03'])
    expect(result.totals).toEqual([30, 7, 0])
  })
})

describe('незареєстровані транзакції', () => {
  const home = household({ openingDate: '2026-01-01', openingBalance: 1000 })
  const real = [expense('2026-01-05', 100, { memberId: 'adam' }), income('2026-01-10', 2000)]
  // За записами 2 900, насправді 2 850: незареєстровані витрати 50.
  const checks = [check('2026-01-20', 2850)]
  const entries = [...real, ...unrecordedEntries(home, real, checks)]
  const base = { kind: 'expense' as const, breakdown: 'member' as const, scope: null }

  it('стоять окремим рядом і входять у витрати місяця', () => {
    const result = monthlyFlows(entries, categories, months, rules, { ...base, unrecorded: true })
    expect(result.series.map((item) => item.key)).toEqual(['adam', UNRECORDED_KEY])
    expect(result.totals[0]).toBe(150)
    expect(result.expenses[0]).toBe(150)
    expect(result.hasUnrecorded).toBe(true)
  })

  it('сховані не входять ні в ряди, ні в підсумки, але перемикач лишається', () => {
    const result = monthlyFlows(entries, categories, months, rules, { ...base, unrecorded: false })
    expect(result.series.map((item) => item.key)).toEqual(['adam'])
    expect(result.totals[0]).toBe(100)
    expect(result.expenses[0]).toBe(100)
    expect(result.hasUnrecorded).toBe(true)
  })

  it('у вибране не входять: вони нічиї', () => {
    const result = monthlyFlows(entries, categories, months, rules, {
      kind: 'expense',
      breakdown: 'total',
      scope: { by: 'member', key: SHARED_KEY },
      unrecorded: true,
    })
    expect(result.totals[0]).toBe(0)
    expect(result.expenses[0]).toBe(150)
    expect(result.hasUnrecorded).toBe(false)
  })

  it('серед надходжень їх тут немає', () => {
    const result = monthlyFlows(entries, categories, months, rules, { ...base, kind: 'income', unrecorded: true })
    expect(result.hasUnrecorded).toBe(false)
    expect(result.incomes[0]).toBe(2000)
  })
})

describe('зміни місяця', () => {
  // 13 повних місяців і поточний: облік із 1 травня 2025, сьогодні 10 червня 2026.
  const long = analysisMonths('2025-05-01', today, rules)
  const values = [200, 100, 110, 120, 130, 90, 60, 150, 100, 100, 100, 120, 150, 40]

  it('до попереднього місяця, до середнього й до того самого місяця торік', () => {
    expect(long).toHaveLength(14)
    const changes = monthChanges(values, long, 12, 3)
    // Травень 2026 = 150; квітень = 120; середнє лютого–квітня = (100 + 100 + 120) ÷ 3; травень 2025 = 200.
    expect(changes.toPrevious).toEqual({ base: 120, diff: 30, share: 0.25 })
    expect(changes.toAverage.base).toBeCloseTo(320 / 3, 10)
    expect(changes.toAverage.share).toBeCloseTo((150 - 320 / 3) / (320 / 3), 10)
    expect(formatPercent(changes.toAverage.share, 'uk', 'always')).toBe('+41%')
    expect(changes.toLastYear).toEqual({ base: 200, diff: -50, share: -0.25 })
  })

  it('середнє за 6 попередніх місяців', () => {
    const changes = monthChanges(values, long, 12, 6)
    // Листопад–квітень: 60 + 150 + 100 + 100 + 100 + 120 = 630, середнє 105.
    expect(changes.toAverage.base).toBeCloseTo(105, 10)
    expect(changes.toAverage.diff).toBeCloseTo(45, 10)
    expect(changes.toAverage.share).toBeCloseTo(45 / 105, 10)
  })

  it('коли попередніх повних місяців бракує, даних немає', () => {
    expect(monthChanges(values, long, 0, 3)).toEqual({
      toPrevious: { base: null, diff: null, share: null },
      toAverage: { base: null, diff: null, share: null },
      toLastYear: { base: null, diff: null, share: null },
    })
    const third = monthChanges(values, long, 2, 3)
    expect(third.toPrevious.share).toBeCloseTo(0.1, 10)
    expect(third.toAverage.base).toBeNull()
    expect(monthChanges(values, long, 3, 3).toAverage.base).toBeCloseTo(410 / 3, 10)
    expect(monthChanges(values, long, 5, 6).toAverage.base).toBeNull()
    expect(monthChanges(values, long, 11, 3).toLastYear.base).toBeNull()
  })

  it('місяць, що ще триває, не порівнюється', () => {
    const changes = monthChanges(values, long, 13, 3)
    expect(changes.toPrevious.base).toBeNull()
    expect(changes.toAverage.base).toBeNull()
    expect(changes.toLastYear.base).toBeNull()
  })

  it('неповний перший місяць не буває базою', () => {
    const partial = analysisMonths('2026-01-15', today, rules)
    const changes = monthChanges([10, 20, 30, 40, 50, 5], partial, 1, 3)
    expect(changes.toPrevious.base).toBeNull()
    expect(monthChanges([10, 20, 30, 40, 50, 5], partial, 4, 3).toAverage.base).toBeCloseTo(30, 10)
    expect(monthChanges([10, 20, 30, 40, 50, 5], partial, 3, 3).toAverage.base).toBeNull()
  })

  it('нульовий знаменник показує «—», а різниця у валюті лишається', () => {
    const delta = deltaTo(500, 0)
    expect(delta).toEqual({ base: 0, diff: 500, share: null })
    expect(formatPercent(delta.share, 'uk')).toBe('—')
    expect(formatPercent(deltaTo(0, 0).share, 'uk')).toBe('—')
  })

  it('від’ємна база не перевертає знак: потік із −100 до −50 покращився на 50%', () => {
    expect(deltaTo(-50, -100)).toEqual({ base: -100, diff: 50, share: 0.5 })
    expect(deltaTo(-150, -100).share).toBe(-0.5)
    expect(deltaTo(50, -100).share).toBe(1.5)
  })
})

describe('лінії періоду', () => {
  it('рахуються лише за повними місяцями: поточний на них не впливає', () => {
    const lines = linesOf([100, 110, 120, 130, 140, 9999], months)
    expect(lines.trend!.slope).toBeCloseTo(10, 10)
    expect(lines.line.slice(0, 5).map((value) => Math.round(value!))).toEqual([100, 110, 120, 130, 140])
    expect(lines.line[5]).toBeNull()
    expect(lines.average).toEqual([100, 105, 110, 120, 130, null])
  })

  it('із двома повними місяцями лінії тренду немає, а ковзне середнє є', () => {
    const two = analysisMonths('2026-04-01', today, rules)
    const lines = linesOf([100, 300, 50], two)
    expect(lines.trend).toBeNull()
    expect(lines.line).toEqual([null, null, null])
    expect(lines.average).toEqual([100, 200, null])
  })

  it('неповний перший місяць теж не рахується', () => {
    const partial = analysisMonths('2026-01-15', today, rules)
    const lines = linesOf([9999, 100, 110, 120, 130, 9999], partial)
    expect(lines.trend!.slope).toBeCloseTo(10, 10)
    expect(lines.line[0]).toBeNull()
    expect(lines.average[1]).toBe(100)
  })

  it('якщо частки якогось місяця немає, ліній немає', () => {
    const lines = linesOf([0.1, null, 0.3, 0.2, 0.2, 0.5], months)
    expect(lines.trend).toBeNull()
    expect(lines.average.every((value) => value === null)).toBe(true)
  })
})

describe('перегляд надходжень і витрат', () => {
  const entries: Transaction[] = []
  const food = [100, 110, 120, 130, 140, 30]
  const rent = [500, 500, 500, 500, 600, 600]
  const fun = [0, 20, 0, 40, 60, 0]
  const pay = [1000, 1000, 1000, 1000, 2000, 0]
  for (let i = 0; i < 6; i++) {
    const month = `2026-0${i + 1}`
    entries.push(expense(`${month}-05`, food[i]!, { categoryId: GROCERIES, memberId: 'eve' }))
    entries.push(expense(`${month}-03`, rent[i]!, { categoryId: RENT, rhythm: 'fixed' }))
    if (fun[i]) entries.push(expense(`${month}-15`, fun[i]!, { categoryId: LEISURE, memberId: 'eve', rhythm: 'oneoff' }))
    if (pay[i]) entries.push(income(`${month}-10`, pay[i]!))
  }
  const view = (query: Partial<FlowViewQuery> = {}) =>
    buildFlowView(entries, categories, months, rules, {
      kind: 'expense',
      breakdown: 'category',
      scope: null,
      unrecorded: true,
      period: 'all',
      unit: 'money',
      window: 3,
      ...query,
    })

  it('ряди, сума й типовий місяць таблиці', () => {
    const result = view()
    expect(result.series.map((item) => item.key)).toEqual([HOUSING, FOOD, LEISURE])
    expect(result.total.values).toEqual([600, 630, 620, 670, 800, 630])
    expect(result.fullCount).toBe(5)
    expect(result.months[result.selected]!.month).toBe('2026-05')
    expect(result.total.row.amount).toBe(800)
    expect(result.unit).toBe('money')
    expect(result.other).toBeNull()
    expect(result.shown.map((item) => item.key)).toEqual([HOUSING, FOOD, LEISURE])
  })

  it('рядок таблиці: сума, зміни й частки збігаються з ручним розрахунком', () => {
    const row = view().series.find((item) => item.key === FOOD)!.row
    expect(row.amount).toBe(140)
    // До квітня: (140 − 130) ÷ 130; до середнього лютого–квітня: (140 − 120) ÷ 120.
    expect(row.changes.toPrevious.share).toBeCloseTo(10 / 130, 10)
    expect(formatPercent(row.changes.toPrevious.share, 'uk', 'always')).toBe('+7,7%')
    expect(row.changes.toAverage.share).toBeCloseTo(20 / 120, 10)
    expect(row.changes.toLastYear.share).toBeNull()
    // Частка у витратах: 140 ÷ 800; від доходу: 140 ÷ 2000.
    expect(row.expenseShare).toBeCloseTo(0.175, 10)
    expect(row.incomeShare).toBeCloseTo(0.07, 10)
    expect(row.ofTotal).toBeCloseTo(0.175, 10)
  })

  it('тренд ряду рахується за повними місяцями періоду', () => {
    const series = view().series.find((item) => item.key === FOOD)!
    expect(series.trend!.slope).toBeCloseTo(10, 10)
    expect(series.trend!.slopeShare).toBeCloseTo(10 / 120, 10)
    expect(series.average).toEqual([100, 105, 110, 120, 130, null])
    // За три місяці: березень–травень, нахил той самий, середнє інше.
    const short = view({ period: 3 }).series.find((item) => item.key === FOOD)!
    expect(short.values).toEqual([120, 130, 140, 30])
    expect(short.trend!.slopeShare).toBeCloseTo(10 / 130, 10)
    expect(short.average).toEqual([120, 125, 130, null])
  })

  it('вибраний місяць керує таблицею; місяця поза періодом немає', () => {
    expect(view({ month: '2026-02' }).total.row.amount).toBe(630)
    const current = view({ month: '2026-06' })
    expect(current.total.row.amount).toBe(630)
    expect(current.total.row.changes.toPrevious.base).toBeNull()
    // Частка від доходу без надходжень місяця — «—».
    expect(current.total.row.incomeShare).toBeNull()
    const outside = view({ period: 3, month: '2026-01' })
    expect(outside.months[outside.selected]!.month).toBe('2026-05')
  })

  it('у відсотках частини — це частки всіх витрат місяця, і разом вони дають 100%', () => {
    const result = view({ unit: 'percent' })
    expect(result.unit).toBe('percent')
    expect(result.percentOf).toBe('expenses')
    expect(result.wholeIsFlat).toBe(true)
    const share = result.series.find((item) => item.key === FOOD)!
    expect(share.values[0]).toBeCloseTo(100 / 600, 10)
    expect(share.values[4]).toBeCloseTo(140 / 800, 10)
    expect(share.amounts).toEqual(food)
    for (const value of result.total.values) expect(value).toBeCloseTo(1, 10)
    // Лінія тренду частки рахується за частками, а тренд у валюті лишається для таблиці.
    expect(share.trend!.mean).toBeCloseTo((100 / 600 + 110 / 630 + 120 / 620 + 130 / 670 + 140 / 800) / 5, 10)
    expect(share.moneyTrend!.slope).toBeCloseTo(10, 10)
  })

  it('усі витрати у відсотках — це частка від надходжень місяця', () => {
    const result = view({ breakdown: 'total', unit: 'percent' })
    expect(result.percentOf).toBe('incomes')
    expect(result.wholeIsFlat).toBe(false)
    expect(result.total.values.slice(0, 5)).toEqual([0.6, 0.63, 0.62, 0.67, 0.4])
    // У червні надходжень ще немає: частки немає.
    expect(result.total.values[5]).toBeNull()
  })

  it('усі надходження разом відсотка не мають, а за типами — мають', () => {
    expect(percentBase('income', 'total', null)).toBeNull()
    expect(percentBase('income', 'category', null)).toBe('incomes')
    expect(percentBase('expense', 'total', { by: 'member', key: 'eve' })).toBe('expenses')
    const result = view({ kind: 'income', breakdown: 'total', unit: 'percent' })
    expect(result.unit).toBe('money')
    expect(result.total.values).toEqual(pay)
    expect(result.total.row.expenseShare).toBeNull()
    expect(result.total.row.incomeShare).toBe(1)
  })

  it('вибраний персонаж: ті самі ряди й таблиця, частка — у витратах сім’ї', () => {
    const result = view({ scope: { by: 'member', key: 'eve' } })
    expect(result.series.map((item) => item.key)).toEqual([FOOD, LEISURE])
    expect(result.total.values).toEqual([100, 130, 120, 170, 200, 30])
    expect(result.total.row.expenseShare).toBeCloseTo(200 / 800, 10)
    expect(result.wholeIsFlat).toBe(false)
    // Тип зберігає своє місце в сімейному порядку: «Житло» перше, «Їжа» друга, «Дозвілля» третє.
    expect(result.series.map((item) => item.rank)).toEqual([1, 2])
    expect(view().series.map((item) => item.rank)).toEqual([0, 1, 2])
    const percent = view({ scope: { by: 'member', key: 'eve' }, breakdown: 'total', unit: 'percent' })
    expect(percent.total.values[4]).toBeCloseTo(0.25, 10)
  })

  it('зайві ряди складаються в «Інше», а в таблиці лишаються окремо', () => {
    const result = view({ top: 1 })
    expect(result.shown.map((item) => item.key)).toEqual([HOUSING])
    expect(result.other!.key).toBe(OTHER_KEY)
    expect(result.other!.values).toEqual([100, 130, 120, 170, 200, 30])
    expect(result.series).toHaveLength(3)
    // Один зайвий ряд в «Інше» не складається: він і так один.
    expect(view({ top: 2 }).other).toBeNull()
  })
})

describe('чистий потік і залишок', () => {
  const home = household({ openingDate: '2026-01-01', openingBalance: 1000, reserveFund: [{ fromMonth: '2026-03', amount: 700 }] })
  const real = [
    income('2026-01-10', 1000),
    expense('2026-01-12', 400),
    income('2026-02-10', 1000),
    expense('2026-02-12', 1300),
    income('2026-03-10', 1000),
    expense('2026-03-12', 500),
    expense('2026-06-05', 100),
    expense('2026-06-20', 50),
  ]
  // 25 лютого насправді 1 200, а за записами 1 300: незареєстровані витрати 100.
  const checks = [check('2026-02-25', 1200)]
  const entries = [...real, ...unrecordedEntries(home, real, checks)]
  const query = { period: 'all' as const, window: 3 as const }

  it('чистий потік — надходження мінус витрати разом із незареєстрованими', () => {
    const net = buildNetView(entries, categories, months, rules, { ...query, unit: 'money', unrecorded: true })
    expect(net.values).toEqual([600, -400, 500, 0, 0, -150])
    expect(net.hasUnrecorded).toBe(true)
    expect(net.incomes).toEqual([1000, 1000, 1000, 0, 0, 0])
    expect(net.expenses).toEqual([400, 1400, 500, 0, 0, 150])
    // Повні місяці: 600, −400, 500, 0, 0; ȳ = 140, Σ(x − x̄)(y − ȳ) = −800, Σ(x − x̄)² = 10.
    expect(net.trend!.slope).toBeCloseTo(-80, 10)
    expect(net.row.amount).toBe(0)
    const hidden = buildNetView(entries, categories, months, rules, { ...query, unit: 'money', unrecorded: false })
    expect(hidden.values).toEqual([600, -300, 500, 0, 0, -150])
  })

  it('у відсотках це норма заощадження; без надходжень її немає', () => {
    const net = buildNetView(entries, categories, months, rules, { ...query, unit: 'percent', unrecorded: true, month: '2026-01' })
    expect(net.unit).toBe('percent')
    expect(net.values).toEqual([0.6, -0.4, 0.5, null, null, null])
    expect(net.amounts).toEqual([600, -400, 500, 0, 0, -150])
    expect(net.row.rate).toBe(0.6)
    expect(net.trend).toBeNull()
    expect(net.moneyTrend!.slope).toBeCloseTo(-80, 10)
  })

  it('залишок — на кінець місяця, у поточному — на сьогодні; запис із майбутньою датою не входить', () => {
    const balance = buildBalanceView(home, real, checks, home.reserveFund, months, today, query)
    expect(balance.values).toEqual([1600, 1200, 1700, 1700, 1700, 1600])
    expect(balance.reserve).toEqual([0, 0, 700, 700, 700, 700])
    expect(balance.unit).toBe('money')
    expect(balance.row.amount).toBe(1700)
    expect(balance.row.changes.toPrevious).toEqual({ base: 1700, diff: 0, share: 0 })
    expect(balance.row.rate).toBeNull()
    const short = buildBalanceView(home, real, checks, home.reserveFund, months, today, { period: 3, window: 3, month: '2026-03' })
    expect(short.values).toEqual([1700, 1700, 1700, 1600])
    expect(short.reserve).toEqual([700, 700, 700, 700])
    expect(short.row.changes.toPrevious.share).toBeCloseTo(500 / 1200, 10)
  })
})
