import { describe, expect, it } from 'vitest'
import {
  currencyName,
  dateRange,
  dateTime,
  dayLabel,
  formatRate,
  longDate,
  monthName,
  monthTitle,
  shortDate,
  shortDateTime,
  shortDayLabel,
} from './format'

const plain = (s: string) => s.replace(/[   ]/g, ' ')
const words = { today: 'Сьогодні', yesterday: 'Вчора' }

describe('показ дат', () => {
  it('назва й заголовок місяця з великої літери, без «р.»', () => {
    expect(monthName(12, 'uk-UA')).toBe('Грудень')
    expect(monthName(1, 'en-GB')).toBe('January')
    expect(monthTitle('2026-12', 'uk-UA')).toBe('Грудень 2026')
    expect(monthTitle('2026-12', 'en-GB')).toBe('December 2026')
    expect(monthTitle('2026-12', 'hu-HU')).toBe('2026. december')
  })

  it('коротка дата показує рік лише для іншого року', () => {
    expect(shortDate('2026-12-05', 'en-GB')).toBe('5 Dec')
    expect(shortDate('2026-12-05', 'en-GB', '2026-12-31')).toBe('5 Dec')
    expect(shortDate('2025-12-05', 'en-GB', '2026-01-02')).toBe('5 Dec 2025')
    expect(longDate('2026-12-05', 'en-GB')).toBe('5 December 2026')
  })

  it('проміжок дат бюджетного місяця', () => {
    expect(plain(dateRange('2026-12-10', '2027-01-09', 'en-GB'))).toBe('10 Dec – 9 Jan')
    expect(plain(dateRange('2026-12-10', '2027-01-09', 'uk-UA'))).toBe('10 груд. – 9 січ.')
    expect(plain(dateRange('2026-11-01', '2026-11-30', 'hu-HU'))).toBe('nov. 1. – nov. 30.')
  })

  it('заголовок дня: сьогодні, вчора, далі дата', () => {
    expect(dayLabel('2026-12-05', '2026-12-05', 'uk-UA', words)).toBe('Сьогодні')
    expect(dayLabel('2026-12-04', '2026-12-05', 'uk-UA', words)).toBe('Вчора')
    expect(dayLabel('2026-12-03', '2026-12-05', 'uk-UA', words)).toBe('чт, 3 грудня')
    expect(dayLabel('2026-12-06', '2026-12-05', 'en-GB', words)).toBe('Sun 6 December')
    expect(dayLabel('2025-12-31', '2026-01-02', 'en-GB', words)).toContain('2025')
  })

  it('день усередині речення: з малої літери, далі коротка дата', () => {
    expect(shortDayLabel('2026-12-05', '2026-12-05', 'uk-UA', words)).toBe('сьогодні')
    expect(shortDayLabel('2026-12-04', '2026-12-05', 'uk-UA', words)).toBe('вчора')
    expect(shortDayLabel('2026-12-03', '2026-12-05', 'uk-UA', words)).toBe('3 груд.')
    expect(shortDayLabel('2025-12-31', '2026-01-02', 'en-GB', words)).toContain('2025')
    expect(shortDayLabel('2026-12-05', '2026-12-05', 'en-GB', { today: 'Today', yesterday: 'Yesterday' })).toBe('today')
  })

  // Час події показується за годинником телефона, тому мітку складено з місцевого часу:
  // перевірка не залежить від часового поясу машини, де йдуть тести.
  const moment = new Date(2026, 11, 5, 14, 42).toISOString()

  it('час події й зіпсована мітка', () => {
    expect(dateTime(moment, 'en-GB')).toBe('5 Dec 2026, 14:42')
    expect(dateTime('сміття', 'en-GB')).toBe('')
  })

  it('короткий час події: без року, якщо він поточний', () => {
    expect(shortDateTime(moment, 'en-GB', '2026-12-31')).toBe('5 Dec, 14:42')
    expect(shortDateTime(moment, 'en-GB', '2027-01-02')).toBe('5 Dec 2026, 14:42')
    expect(shortDateTime(moment, 'en-GB')).toBe('5 Dec, 14:42')
    expect(shortDateTime('сміття', 'en-GB', '2026-12-31')).toBe('')
  })

  it('назва валюти й курс мовою інтерфейсу', () => {
    expect(currencyName('EUR', 'en-GB')).toBe('Euro')
    expect(currencyName('EUR', 'uk-UA')).toBe('євро')
    expect(formatRate('395.5', 'uk-UA')).toBe('395,5')
    expect(formatRate('0.0025', 'en-GB')).toBe('0.0025')
    expect(plain(formatRate('1234.5', 'uk-UA'))).toBe('1 234,5')
  })
})
