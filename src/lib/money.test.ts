import { describe, expect, it } from 'vitest'
import {
  convertToBase,
  currencySymbol,
  decimalsOf,
  formatMoney,
  formatMoneyCompact,
  isValidRate,
  minorToDecimalString,
  normalizeRate,
  parseAmount,
  parseSignedAmount,
} from './money'

describe('parseSignedAmount', () => {
  it('приймає мінус у різних написаннях', () => {
    expect(parseSignedAmount('-1 500', 0)).toBe(-1500)
    expect(parseSignedAmount('−12,5', 2)).toBe(-1250)
    expect(parseSignedAmount(' –7 ', 0)).toBe(-7)
    expect(parseSignedAmount('250 000', 0)).toBe(250000)
  })

  it('нуль лишається нулем без знака, сміття відхиляється', () => {
    expect(Object.is(parseSignedAmount('-0', 0), 0)).toBe(true)
    expect(parseSignedAmount('--5', 0)).toBeNull()
    expect(parseSignedAmount('-', 0)).toBeNull()
    expect(parseSignedAmount('', 2)).toBeNull()
    expect(parseSignedAmount('5-', 0)).toBeNull()
  })
})

describe('parseAmount', () => {
  it('розбирає суми з комою, крапкою й пробілами', () => {
    expect(parseAmount('1234', 0)).toBe(1234)
    expect(parseAmount('1 234,5', 2)).toBe(123450)
    expect(parseAmount('1 234.56', 2)).toBe(123456)
    expect(parseAmount('0,07', 2)).toBe(7)
    expect(parseAmount('12.', 2)).toBe(1200)
    expect(parseAmount('007', 0)).toBe(7)
    expect(parseAmount('0', 2)).toBe(0)
  })

  it('відхиляє зайву точність, сміття й надто великі числа', () => {
    expect(parseAmount('12,5', 0)).toBeNull()
    expect(parseAmount('1,234', 2)).toBeNull()
    expect(parseAmount('', 2)).toBeNull()
    expect(parseAmount('-5', 2)).toBeNull()
    expect(parseAmount('1e5', 2)).toBeNull()
    expect(parseAmount('12a', 2)).toBeNull()
    expect(parseAmount('1234567890', 0)).toBeNull()
    expect(parseAmount('999999999,99', 2)).toBe(99999999999)
  })

  it('не втрачає копійки на дробових числах', () => {
    expect(parseAmount('0,1', 2)! + parseAmount('0,2', 2)!).toBe(30)
    expect(parseAmount('19,99', 2)).toBe(1999)
    expect(parseAmount('1,15', 2)).toBe(115)
  })
})

describe('minorToDecimalString', () => {
  it('показує мінімальні одиниці десятковим рядком', () => {
    expect(minorToDecimalString(123450, 2)).toBe('1234.50')
    expect(minorToDecimalString(7, 2)).toBe('0.07')
    expect(minorToDecimalString(1234, 0)).toBe('1234')
    expect(minorToDecimalString(-50, 2)).toBe('-0.50')
    expect(() => minorToDecimalString(1.5, 2)).toThrow(RangeError)
  })
})

describe('formatMoney', () => {
  const nbsp = (s: string) => s.replace(/[  ]/g, ' ')

  it('форматує за правилами мови', () => {
    expect(nbsp(formatMoney(1234568, 'HUF', 'uk-UA'))).toBe('1 234 568 Ft')
    expect(nbsp(formatMoney(123450, 'EUR', 'uk-UA'))).toBe('1 234,50 €')
    expect(formatMoney(123450, 'EUR', 'en-GB')).toBe('€1,234.50')
    expect(nbsp(formatMoney(1234568, 'HUF', 'hu-HU'))).toBe('1 234 568 Ft')
  })

  it('показує знак, коли просять', () => {
    expect(nbsp(formatMoney(5000, 'HUF', 'uk-UA', 'always'))).toBe('+5 000 Ft')
    expect(nbsp(formatMoney(-5000, 'HUF', 'uk-UA', 'never'))).toBe('5 000 Ft')
    expect(nbsp(formatMoney(0, 'HUF', 'uk-UA', 'always'))).toBe('0 Ft')
    // Протилежне до нуля — теж нуль, без мінуса: «платежі −0 Ft» у прогнозі не буває.
    expect(nbsp(formatMoney(-0, 'HUF', 'uk-UA'))).toBe('0 Ft')
    expect(nbsp(formatMoney(-0, 'EUR', 'uk-UA'))).toBe('0,00 €')
  })

  it('знає кількість знаків валют', () => {
    expect(decimalsOf('HUF')).toBe(0)
    expect(decimalsOf('EUR')).toBe(2)
    expect(decimalsOf('XXX')).toBe(2)
  })

  it('коротка сума для осі графіка: без валюти, з тисячами й мільйонами', () => {
    expect(nbsp(formatMoneyCompact(800_000, 'HUF', 'uk-UA'))).toBe('800 тис.')
    expect(nbsp(formatMoneyCompact(1_250_000, 'HUF', 'uk-UA'))).toBe('1,25 млн')
    expect(formatMoneyCompact(1_250_000, 'HUF', 'en-US')).toBe('1.25M')
    expect(formatMoneyCompact(250_000, 'HUF', 'en-US')).toBe('250K')
    // Євро зберігаються в центах: 2 500,00 € — це «2,5 тис.».
    expect(nbsp(formatMoneyCompact(250_000, 'EUR', 'uk-UA'))).toBe('2,5 тис.')
    expect(formatMoneyCompact(0, 'HUF', 'uk-UA')).toBe('0')
    expect(formatMoneyCompact(-0, 'HUF', 'uk-UA')).toBe('0')
    expect(nbsp(formatMoneyCompact(-500_000, 'HUF', 'en-US'))).toBe('-500K')
  })

  it('дає позначку валюти окремо від суми', () => {
    expect(currencySymbol('HUF', 'uk-UA')).toBe('Ft')
    expect(currencySymbol('HUF', 'hu-HU')).toBe('Ft')
    expect(currencySymbol('EUR', 'en-GB')).toBe('€')
    // Та сама позначка, що й у повній сумі.
    expect(formatMoney(100, 'UAH', 'uk-UA')).toContain(currencySymbol('UAH', 'uk-UA'))
    // Код, якого не знає Intl, лишається кодом.
    expect(currencySymbol('ZZ', 'uk-UA')).toBe('ZZ')
  })
})

describe('курси', () => {
  it('нормалізує введений курс', () => {
    expect(normalizeRate(' 395,50 ')).toBe('395.5')
    expect(normalizeRate('8.2')).toBe('8.2')
    expect(normalizeRate('400')).toBe('400')
    expect(normalizeRate('0,0025')).toBe('0.0025')
    expect(normalizeRate('012.340')).toBe('12.34')
    expect(normalizeRate('395.')).toBe('395')
  })

  it('відхиляє нуль, від\'ємні й нечислові значення', () => {
    expect(normalizeRate('0')).toBeNull()
    expect(normalizeRate('0,000')).toBeNull()
    expect(normalizeRate('-5')).toBeNull()
    expect(normalizeRate('abc')).toBeNull()
    expect(normalizeRate('1,2345678')).toBeNull()
    expect(normalizeRate('')).toBeNull()
  })

  it('перевіряє збережений курс', () => {
    expect(isValidRate('395.5')).toBe(true)
    expect(isValidRate('395.50')).toBe(false)
    expect(isValidRate('395,5')).toBe(false)
    expect(isValidRate(395.5)).toBe(false)
  })
})

describe('convertToBase', () => {
  it('євро у форинти: 25,00 € за курсом 395,5 дає 9 888 Ft', () => {
    // 25 × 395,5 = 9 887,5 → половина йде вгору
    expect(convertToBase(2500, 'EUR', '395.5', 'HUF')).toBe(9888)
    expect(convertToBase(100, 'EUR', '395.5', 'HUF')).toBe(396)
    expect(convertToBase(1, 'EUR', '395.5', 'HUF')).toBe(4)
  })

  it('гривні у форинти й форинти в євро', () => {
    expect(convertToBase(50000, 'UAH', '8.2', 'HUF')).toBe(4100)
    // база EUR: 1 HUF = 0,0025 EUR → 10 000 Ft = 25,00 €
    expect(convertToBase(10000, 'HUF', '0.0025', 'EUR')).toBe(2500)
    expect(convertToBase(1999, 'USD', '0.92', 'EUR')).toBe(1839)
  })

  it('та сама валюта з курсом 1 не змінює суму', () => {
    expect(convertToBase(12345, 'HUF', '1', 'HUF')).toBe(12345)
  })

  it('великі суми рахує без втрати точності', () => {
    expect(convertToBase(99999999999, 'EUR', '412.123456', 'HUF')).toBe(412123455996)
    expect(convertToBase(0, 'EUR', '395.5', 'HUF')).toBe(0)
  })

  it('відхиляє неправильні дані', () => {
    expect(() => convertToBase(-1, 'EUR', '395.5', 'HUF')).toThrow(RangeError)
    expect(() => convertToBase(1.5, 'EUR', '395.5', 'HUF')).toThrow(RangeError)
    expect(() => convertToBase(100, 'EUR', '395,5', 'HUF')).toThrow(RangeError)
  })
})
