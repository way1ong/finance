import { describe, expect, it } from 'vitest'
import {
  FIRST_MONTH,
  addMonths,
  budgetMonthOf,
  budgetMonthRange,
  budgetMonthStart,
  diffMonths,
  isMonthKey,
  monthKeyOf,
  normalizeMonthStarts,
  parseMonthKey,
  setMonthStart,
  startDayFor,
  type MonthStartRule,
} from './month'
import { addDays } from './date'

describe('month', () => {
  it('будує ключ місяця з місцевої дати', () => {
    expect(monthKeyOf(new Date(2026, 0, 31, 23, 59))).toBe('2026-01')
    expect(monthKeyOf(new Date(2026, 11, 1))).toBe('2026-12')
  })

  it('перевіряє й розбирає ключ', () => {
    expect(isMonthKey('2026-12')).toBe(true)
    expect(isMonthKey('2026-13')).toBe(false)
    expect(isMonthKey('2026-1')).toBe(false)
    expect(isMonthKey(202612)).toBe(false)
    expect(parseMonthKey('2026-03')).toEqual({ year: 2026, month: 3 })
    expect(() => parseMonthKey('nope')).toThrow(RangeError)
  })

  it('додає місяці через межу року в обидва боки', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2026-05', 14)).toBe('2027-07')
    expect(addMonths('2026-05', -17)).toBe('2024-12')
    expect(addMonths('2026-05', 0)).toBe('2026-05')
  })

  it('рахує різницю в місяцях', () => {
    expect(diffMonths('2026-01', '2026-12')).toBe(11)
    expect(diffMonths('2026-12', '2027-01')).toBe(1)
    expect(diffMonths('2027-01', '2026-12')).toBe(-1)
  })
})

const from = (day: number): MonthStartRule[] => [{ fromMonth: FIRST_MONTH, day }]

describe('бюджетний місяць', () => {
  it('з першого числа збігається з календарним', () => {
    expect(budgetMonthRange('2026-12', from(1))).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(budgetMonthRange('2026-02', from(1))).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(budgetMonthOf('2026-12-31', from(1))).toBe('2026-12')
    expect(budgetMonthOf('2026-12-01', from(1))).toBe('2026-12')
  })

  it('з 10-го: від зарплати до зарплати, назва за місяцем початку', () => {
    expect(budgetMonthRange('2026-12', from(10))).toEqual({ from: '2026-12-10', to: '2027-01-09' })
    expect(budgetMonthOf('2026-12-09', from(10))).toBe('2026-11')
    expect(budgetMonthOf('2026-12-10', from(10))).toBe('2026-12')
    expect(budgetMonthOf('2027-01-09', from(10))).toBe('2026-12')
    expect(budgetMonthOf('2027-01-10', from(10))).toBe('2027-01')
  })

  it('з 25-го: назва за місяцем, на який припадає більша частина', () => {
    expect(budgetMonthRange('2026-12', from(25))).toEqual({ from: '2026-11-25', to: '2026-12-24' })
    expect(budgetMonthOf('2026-12-24', from(25))).toBe('2026-12')
    expect(budgetMonthOf('2026-12-25', from(25))).toBe('2027-01')
    expect(budgetMonthRange('2026-03', from(28))).toEqual({ from: '2026-02-28', to: '2026-03-27' })
  })

  it('межа 15/16 перемикає правило назви', () => {
    expect(budgetMonthStart('2026-06', from(15))).toBe('2026-06-15')
    expect(budgetMonthStart('2026-06', from(16))).toBe('2026-05-16')
  })

  it('кожна дата належить рівно одному місяцю, місяці йдуть без дір', () => {
    for (const day of [1, 2, 10, 15, 16, 25, 28]) {
      const rules = from(day)
      let date = '2025-12-20'
      for (let i = 0; i < 800; i++) {
        const month = budgetMonthOf(date, rules)
        const range = budgetMonthRange(month, rules)
        expect(range.from <= date && date <= range.to, `${day}: ${date} у ${month}`).toBe(true)
        date = addDays(date, 1)
      }
      expect(addDays(budgetMonthRange('2026-07', rules).to, 1)).toBe(budgetMonthRange('2026-08', rules).from)
    }
  })

  it('зміна дня діє з вибраного місяця, минулі місяці не чіпає', () => {
    const rules = setMonthStart(from(1), '2026-12', 10)
    expect(rules).toEqual([
      { fromMonth: FIRST_MONTH, day: 1 },
      { fromMonth: '2026-12', day: 10 },
    ])
    expect(budgetMonthRange('2026-10', rules)).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    // Перехідний місяць довший: він триває до нового початку.
    expect(budgetMonthRange('2026-11', rules)).toEqual({ from: '2026-11-01', to: '2026-12-09' })
    expect(budgetMonthRange('2026-12', rules)).toEqual({ from: '2026-12-10', to: '2027-01-09' })
    expect(budgetMonthOf('2026-12-05', rules)).toBe('2026-11')
    expect(startDayFor('2026-11', rules)).toBe(1)
    expect(startDayFor('2027-03', rules)).toBe(10)
  })

  it('перехід між правилами назви не лишає дір і накладок', () => {
    const cases: MonthStartRule[][] = [
      setMonthStart(from(1), '2026-12', 25),
      setMonthStart(from(25), '2027-01', 1),
      setMonthStart(from(25), '2027-01', 10),
      setMonthStart(from(10), '2026-12', 20),
      setMonthStart(setMonthStart(from(1), '2026-06', 16), '2026-09', 3),
    ]
    for (const rules of cases) {
      let date = '2026-01-01'
      let prev = budgetMonthOf(date, rules)
      for (let i = 0; i < 600; i++) {
        const month = budgetMonthOf(date, rules)
        const range = budgetMonthRange(month, rules)
        expect(range.from <= date && date <= range.to, `${JSON.stringify(rules)}: ${date} у ${month}`).toBe(true)
        expect(month === prev || month === addMonths(prev, 1), `${date}: ${prev} → ${month}`).toBe(true)
        prev = month
        date = addDays(date, 1)
      }
    }
    const to25 = setMonthStart(from(1), '2026-12', 25)
    expect(budgetMonthRange('2026-11', to25)).toEqual({ from: '2026-11-01', to: '2026-11-24' })
    const to1 = setMonthStart(from(25), '2027-01', 1)
    expect(budgetMonthRange('2026-12', to1)).toEqual({ from: '2026-11-25', to: '2026-12-31' })
  })

  it('нове правило замінює пізніші, а «для всієї історії» — усі', () => {
    const rules = setMonthStart(setMonthStart(from(1), '2026-06', 10), '2026-09', 20)
    expect(setMonthStart(rules, '2026-07', 5)).toEqual([
      { fromMonth: FIRST_MONTH, day: 1 },
      { fromMonth: '2026-06', day: 10 },
      { fromMonth: '2026-07', day: 5 },
    ])
    expect(setMonthStart(rules, null, 12)).toEqual(from(12))
    expect(setMonthStart(rules, '2026-06', 1)).toEqual(from(1))
    expect(() => setMonthStart(rules, '2026-06', 29)).toThrow(RangeError)
    expect(() => setMonthStart(rules, '2026-06', 0)).toThrow(RangeError)
  })

  it('впорядковує й чистить збережені правила', () => {
    expect(normalizeMonthStarts(undefined)).toEqual(from(1))
    expect(normalizeMonthStarts([])).toEqual(from(1))
    expect(
      normalizeMonthStarts([
        { fromMonth: '2026-09', day: 10 },
        { fromMonth: FIRST_MONTH, day: 1 },
        { fromMonth: 'bad', day: 5 },
        { fromMonth: '2026-10', day: 31 },
        { fromMonth: '2026-11', day: 10 },
      ]),
    ).toEqual([
      { fromMonth: FIRST_MONTH, day: 1 },
      { fromMonth: '2026-09', day: 10 },
    ])
  })
})
