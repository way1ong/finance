import { describe, expect, it } from 'vitest'
import { DEFAULT_MONTH_STARTS } from './month'
import { averageSpent, budgetLines, hasLimit, isVariableExpense, limitFor, monthProgress, topLevelLimits, variableSpent } from './budgets'
import { presetId, seedCategories } from './categories'
import { budget, tx } from './testkit'

const categories = seedCategories()
const food = presetId('expense.food')
const groceries = presetId('expense.food.groceries')
const cafe = presetId('expense.food.cafe')
const leisure = presetId('expense.leisure')
const car = presetId('expense.car')
const fuel = presetId('expense.car.fuel')
const insurance = presetId('expense.car.insurance')
const december = { from: '2026-12-01', to: '2026-12-31' }

describe('ліміти', () => {
  it('ліміт діє з місяця, коли його встановили; минулі місяці лишаються без нього', () => {
    const limit = budget(food, [{ fromMonth: '2026-10', amount: 150_000 }, { fromMonth: '2027-01', amount: 180_000 }])
    expect(limitFor(limit, '2026-09')).toBe(0)
    expect(limitFor(limit, '2026-10')).toBe(150_000)
    expect(limitFor(limit, '2026-12')).toBe(150_000)
    expect(limitFor(limit, '2027-02')).toBe(180_000)
  })

  it('тип має ліміт, доки той діє зараз або призначений наперед', () => {
    expect(hasLimit(budget(food, [{ fromMonth: '2026-10', amount: 150_000 }]), '2026-12')).toBe(true)
    // Ліміт іще не почав діяти, але вже призначений.
    expect(hasLimit(budget(food, [{ fromMonth: '2027-01', amount: 150_000 }]), '2026-12')).toBe(true)
    // Знятий із цього місяця: тип знову без ліміту.
    expect(hasLimit(budget(food, [{ fromMonth: '2026-10', amount: 150_000 }, { fromMonth: '2026-12', amount: 0 }]), '2026-12')).toBe(false)
    // Знятий лише з наступного місяця: цього місяця він іще діє.
    expect(hasLimit(budget(food, [{ fromMonth: '2026-10', amount: 150_000 }, { fromMonth: '2027-01', amount: 0 }]), '2026-12')).toBe(true)
    expect(hasLimit(budget(food, [{ fromMonth: '2026-10', amount: 150_000 }], { deleted: true }), '2026-12')).toBe(false)
  })

  it('у ліміт входять лише змінні витрати', () => {
    expect(isVariableExpense(tx())).toBe(true)
    expect(isVariableExpense(tx({ rhythm: 'fixed' }))).toBe(false)
    expect(isVariableExpense(tx({ kind: 'income' }))).toBe(false)
    expect(isVariableExpense(tx({ deleted: true }))).toBe(false)
  })

  it('факт — змінні витрати типу разом із підтипами за місяць', () => {
    const entries = [
      tx({ date: '2026-12-02', categoryId: groceries, amount: 20_000 }),
      tx({ date: '2026-12-03', categoryId: cafe, amount: 5_000 }),
      tx({ date: '2026-12-04', categoryId: food, amount: 1_000 }),
      tx({ date: '2026-11-30', categoryId: groceries, amount: 9_000 }),
      tx({ date: '2026-12-05', categoryId: leisure, amount: 7_000 }),
      tx({ date: '2026-12-05', categoryId: groceries, amount: 3_000, rhythm: 'oneoff' }),
      tx({ date: '2026-12-05', categoryId: groceries, amount: 4_000, deleted: true }),
    ]
    expect(variableSpent(entries, categories, food, december.from, december.to)).toBe(26_000)
    expect(variableSpent(entries, categories, groceries, december.from, december.to)).toBe(20_000)
    expect(variableSpent(entries, categories, cafe, december.from, december.to)).toBe(5_000)
  })

  it('середнє за повні місяці: підказка для ліміту; без повних місяців її немає', () => {
    const entries = [
      tx({ date: '2026-09-10', categoryId: groceries, amount: 100_000 }),
      tx({ date: '2026-10-10', categoryId: cafe, amount: 50_000 }),
      tx({ date: '2026-10-11', categoryId: groceries, amount: 30_000, rhythm: 'fixed' }),
      tx({ date: '2026-12-02', categoryId: groceries, amount: 999_000 }),
    ]
    // Місяць без витрат теж рахується: (100 000 + 50 000 + 0) ÷ 3.
    expect(averageSpent(entries, categories, food, ['2026-09', '2026-10', '2026-11'], DEFAULT_MONTH_STARTS)).toBe(50_000)
    expect(averageSpent(entries, categories, cafe, ['2026-10', '2026-11'], DEFAULT_MONTH_STARTS)).toBe(25_000)
    expect(averageSpent(entries, categories, leisure, ['2026-11'], DEFAULT_MONTH_STARTS)).toBe(0)
    expect(averageSpent(entries, categories, food, [], DEFAULT_MONTH_STARTS)).toBeNull()
  })

  it('план і факт по типах із лімітом, у порядку списку типів', () => {
    const budgets = [
      budget(leisure, [{ fromMonth: '2026-10', amount: 30_000 }]),
      budget(fuel, [{ fromMonth: '2026-10', amount: 40_000 }]),
      budget(food, [{ fromMonth: '2026-10', amount: 100_000 }]),
      budget(presetId('expense.clothes'), [{ fromMonth: '2026-10', amount: 50_000 }, { fromMonth: '2026-12', amount: 0 }]),
      budget(presetId('expense.health'), [{ fromMonth: '2026-10', amount: 20_000 }], { deleted: true }),
      budget('missing', [{ fromMonth: '2026-10', amount: 20_000 }]),
    ]
    const entries = [
      tx({ date: '2026-12-02', categoryId: groceries, amount: 60_000 }),
      tx({ date: '2026-12-03', categoryId: leisure, amount: 45_000 }),
    ]
    expect(budgetLines(budgets, categories, entries, '2026-12', december)).toEqual([
      { categoryId: food, limit: 100_000, spent: 60_000, left: 40_000, used: 0.6 },
      { categoryId: fuel, limit: 40_000, spent: 0, left: 40_000, used: 0 },
      { categoryId: leisure, limit: 30_000, spent: 45_000, left: -15_000, used: 1.5 },
    ])
    // У листопаді ліміт на одяг іще діяв.
    expect(budgetLines(budgets, categories, [], '2026-11', { from: '2026-11-01', to: '2026-11-30' }).map((line) => line.categoryId)).toContain(
      presetId('expense.clothes'),
    )
    expect(budgetLines(budgets, categories, entries, '2026-09', { from: '2026-09-01', to: '2026-09-30' })).toEqual([])
  })

  it('ліміти за типами верхнього рівня: власний, а без нього — сума підтипів', () => {
    const budgets = [
      budget(food, [{ fromMonth: '2026-10', amount: 100_000 }]),
      budget(groceries, [{ fromMonth: '2026-10', amount: 80_000 }]),
      budget(fuel, [{ fromMonth: '2026-10', amount: 40_000 }]),
      budget(insurance, [{ fromMonth: '2026-10', amount: 10_000 }]),
      budget(leisure, [{ fromMonth: '2027-01', amount: 30_000 }]),
      budget(presetId('income.salary'), [{ fromMonth: '2026-10', amount: 999 }]),
    ]
    expect(topLevelLimits(budgets, categories, '2026-12')).toEqual(new Map([[food, 100_000], [car, 50_000]]))
    expect(topLevelLimits(budgets, categories, '2027-01').get(leisure)).toBe(30_000)
    expect(topLevelLimits([], categories, '2026-12').size).toBe(0)
  })

  it('частка місяця, що минула', () => {
    expect(monthProgress('2026-11-30', december)).toBe(0)
    expect(monthProgress('2026-12-01', december)).toBeCloseTo(1 / 31)
    expect(monthProgress('2026-12-15', december)).toBeCloseTo(15 / 31)
    expect(monthProgress('2026-12-31', december)).toBe(1)
    expect(monthProgress('2027-01-04', december)).toBe(1)
  })
})
