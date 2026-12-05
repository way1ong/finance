import { describe, expect, it } from 'vitest'
import { addMonths, isMonthKey, monthKeyOf, parseMonthKey } from './month'

describe('month', () => {
  it('будує ключ місяця з місцевої дати', () => {
    expect(monthKeyOf(new Date(2026, 0, 31, 23, 59))).toBe('2026-01')
    expect(monthKeyOf(new Date(2026, 11, 1))).toBe('2026-12')
  })

  it('перевіряє й розбирає ключ', () => {
    expect(isMonthKey('2026-12')).toBe(true)
    expect(isMonthKey('2026-13')).toBe(false)
    expect(isMonthKey('2026-1')).toBe(false)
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
})
