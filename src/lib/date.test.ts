import { describe, expect, it } from 'vitest'
import { addDays, clampDate, daysInMonth, diffDays, isIsoDate, isoOf, parseIso, toIso, toLocalDate, weekdayOf } from './date'

describe('дати', () => {
  it('перевіряє справжність дати', () => {
    expect(isIsoDate('2026-12-05')).toBe(true)
    expect(isIsoDate('2024-02-29')).toBe(true)
    expect(isIsoDate('2026-02-29')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(isIsoDate('2026-1-01')).toBe(false)
    expect(isIsoDate('2026-12-05T10:00')).toBe(false)
    expect(isIsoDate(20261205)).toBe(false)
  })

  it('розбирає й складає дату', () => {
    expect(parseIso('2026-03-09')).toEqual({ year: 2026, month: 3, day: 9 })
    expect(toIso(2026, 3, 9)).toBe('2026-03-09')
    expect(() => parseIso('2026-02-30')).toThrow(RangeError)
  })

  it('знає довжину місяців', () => {
    expect(daysInMonth(2026, 2)).toBe(28)
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2026, 12)).toBe(31)
  })

  it('додає дні через межі місяця, року й переведення годинника', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30')
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26')
    expect(addDays('2026-05-10', 0)).toBe('2026-05-10')
  })

  it('рахує різницю в днях', () => {
    expect(diffDays('2026-12-01', '2026-12-15')).toBe(14)
    expect(diffDays('2026-12-15', '2026-12-01')).toBe(-14)
    expect(diffDays('2026-03-28', '2026-03-30')).toBe(2)
    expect(diffDays('2025-12-05', '2026-12-05')).toBe(365)
  })

  it('визначає день тижня', () => {
    expect(weekdayOf('2026-12-05')).toBe(6)
    expect(weekdayOf('2026-12-06')).toBe(0)
    expect(weekdayOf('2026-12-07')).toBe(1)
  })

  it('підтягує дату в межі проміжку', () => {
    expect(clampDate('2026-12-05', '2026-11-10', '2026-12-09')).toBe('2026-12-05')
    expect(clampDate('2026-12-05', '2026-10-10', '2026-11-09')).toBe('2026-11-09')
    expect(clampDate('2026-12-05', '2026-12-10', '2027-01-09')).toBe('2026-12-10')
  })

  it('місцева дата: туди й назад без зсуву', () => {
    expect(isoOf(new Date(2026, 11, 5, 23, 59))).toBe('2026-12-05')
    expect(isoOf(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01')
    expect(isoOf(toLocalDate('2026-06-30'))).toBe('2026-06-30')
  })
})
