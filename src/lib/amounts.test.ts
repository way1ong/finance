import { describe, expect, it } from 'vitest'
import { amountFor, latestAmount, normalizeAmounts, setAmountFrom } from './amounts'
import { FIRST_MONTH } from './month'

describe('суми, що змінюються з місяця', () => {
  const rules = [
    { fromMonth: FIRST_MONTH, amount: 100 },
    { fromMonth: '2026-06', amount: 120 },
    { fromMonth: '2027-01', amount: 150 },
  ]

  it('діє останнє правило, що вже почалось', () => {
    expect(amountFor(rules, '2026-05')).toBe(100)
    expect(amountFor(rules, '2026-06')).toBe(120)
    expect(amountFor(rules, '2026-12')).toBe(120)
    expect(amountFor(rules, '2027-01')).toBe(150)
    expect(amountFor(rules, '2030-01')).toBe(150)
  })

  it('порядок правил у списку значення не має', () => {
    expect(amountFor([...rules].reverse(), '2026-07')).toBe(120)
  })

  it('до першого правила: та сама сума для платежу, нуль для ліміту', () => {
    const late = [{ fromMonth: '2026-10', amount: 200 }]
    expect(amountFor(late, '2026-09')).toBe(200)
    expect(amountFor(late, '2026-09', 'none')).toBe(0)
    expect(amountFor(late, '2026-10', 'none')).toBe(200)
    expect(amountFor([], '2026-09')).toBe(0)
  })

  it('нова сума діє з вибраного місяця й не чіпає минулі', () => {
    const next = setAmountFrom([{ fromMonth: FIRST_MONTH, amount: 100 }], '2026-12', 130)
    expect(next).toEqual([
      { fromMonth: FIRST_MONTH, amount: 100 },
      { fromMonth: '2026-12', amount: 130 },
    ])
    expect(amountFor(next, '2026-11')).toBe(100)
    expect(amountFor(next, '2026-12')).toBe(130)
  })

  it('пізніші правила замінюються новим', () => {
    expect(setAmountFrom(rules, '2026-08', 90)).toEqual([
      { fromMonth: FIRST_MONTH, amount: 100 },
      { fromMonth: '2026-06', amount: 120 },
      { fromMonth: '2026-08', amount: 90 },
    ])
  })

  it('«для всієї історії» лишає одне правило', () => {
    expect(setAmountFrom(rules, null, 77)).toEqual([{ fromMonth: FIRST_MONTH, amount: 77 }])
  })

  it('та сама сума нового правила не створює', () => {
    expect(setAmountFrom([{ fromMonth: FIRST_MONTH, amount: 100 }], '2026-12', 100)).toEqual([{ fromMonth: FIRST_MONTH, amount: 100 }])
  })

  it('нуль знімає ліміт із вибраного місяця', () => {
    const next = setAmountFrom([{ fromMonth: '2026-10', amount: 200 }], '2026-12', 0)
    expect(amountFor(next, '2026-11', 'none')).toBe(200)
    expect(amountFor(next, '2026-12', 'none')).toBe(0)
  })

  it('відкидає неправильні правила й неправильні суми', () => {
    expect(
      normalizeAmounts([
        { fromMonth: '2026-13', amount: 5 },
        { fromMonth: '2026-02', amount: -1 },
        { fromMonth: '2026-03', amount: 1.5 },
        { fromMonth: '2026-04', amount: 10 },
      ]),
    ).toEqual([{ fromMonth: '2026-04', amount: 10 }])
    expect(normalizeAmounts(null)).toEqual([])
    expect(() => setAmountFrom([], '2026-12', -5)).toThrow(RangeError)
    expect(() => setAmountFrom([], 'грудень', 5)).toThrow(RangeError)
  })

  it('остання сума — та, що діє найпізніше', () => {
    expect(latestAmount(rules)).toBe(150)
    expect(latestAmount([])).toBe(0)
  })
})
