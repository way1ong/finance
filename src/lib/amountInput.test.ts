import { describe, expect, it } from 'vitest'
import {
  amountToText,
  displayInput,
  fitDecimals,
  inputToMinor,
  minorToInput,
  numberSeparators,
  pressKey,
  type AmountKey,
} from './amountInput'
import { parseSignedAmount } from './money'

const type = (keys: string, decimals: number, start = '') =>
  [...keys].reduce((state, ch) => {
    const key = (ch === ',' ? 'sep' : ch === '<' ? 'back' : ch === 'C' ? 'clear' : ch) as AmountKey
    return pressKey(state, key, decimals)
  }, start)

describe('введення суми', () => {
  it('набирає цілу суму', () => {
    expect(type('12500', 0)).toBe('12500')
    expect(inputToMinor(type('12500', 0), 0)).toBe(12500)
  })

  it('дробова частина обмежена точністю валюти', () => {
    expect(type('12,5', 2)).toBe('12.5')
    expect(type('12,567', 2)).toBe('12.56')
    expect(inputToMinor(type('12,5', 2), 2)).toBe(1250)
    expect(inputToMinor(type('0,07', 2), 2)).toBe(7)
  })

  it('у валюті без копійок кома не діє', () => {
    expect(type('12,5', 0)).toBe('125')
  })

  it('кома на початку дає «0,»; друга кома ігнорується', () => {
    expect(type(',5', 2)).toBe('0.5')
    expect(type('1,,5', 2)).toBe('1.5')
  })

  it('провідний нуль замінюється цифрою', () => {
    expect(type('007', 0)).toBe('7')
    expect(type('0', 0)).toBe('0')
  })

  it('стирання по одному символу й очищення', () => {
    expect(type('12,5<', 2)).toBe('12.')
    expect(type('12,5<<', 2)).toBe('12')
    expect(type('5<<<', 2)).toBe('')
    expect(type('123C', 0)).toBe('')
  })

  it('не дає набрати більше 9 цифр цілої частини', () => {
    expect(type('12345678901', 0)).toBe('123456789')
    expect(type('123456789,99', 2)).toBe('123456789.99')
  })

  it('порожнє й незавершене значення', () => {
    expect(inputToMinor('', 2)).toBe(0)
    expect(inputToMinor('12.', 2)).toBe(1200)
  })
})

describe('редагування наявної суми', () => {
  it('без зайвих нулів', () => {
    expect(minorToInput(125000, 2)).toBe('1250')
    expect(minorToInput(125050, 2)).toBe('1250.5')
    expect(minorToInput(125055, 2)).toBe('1250.55')
    expect(minorToInput(12500, 0)).toBe('12500')
    expect(minorToInput(1000, 0)).toBe('1000')
    expect(minorToInput(0, 2)).toBe('')
  })

  it('туди й назад дає ту саму суму', () => {
    for (const [minor, decimals] of [
      [1, 2],
      [100, 2],
      [1999, 2],
      [100000, 0],
      [7, 0],
    ] as const) {
      expect(inputToMinor(minorToInput(minor, decimals), decimals)).toBe(minor)
    }
  })

  it('зміна валюти обрізає дробову частину', () => {
    expect(fitDecimals('12.56', 0)).toBe('12')
    expect(fitDecimals('0.5', 0)).toBe('')
    expect(fitDecimals('12.56', 2)).toBe('12.56')
    expect(fitDecimals('1250', 2)).toBe('1250')
  })
})

describe('показ набраного', () => {
  const plain = (s: string) => s.replace(/[  ]/g, ' ')

  it('групує розряди й ставить кому мови', () => {
    expect(plain(displayInput('1234567', 'uk-UA'))).toBe('1 234 567')
    expect(plain(displayInput('1234.5', 'uk-UA'))).toBe('1 234,5')
    expect(displayInput('1234.5', 'en-GB')).toBe('1,234.5')
    expect(plain(displayInput('1234.', 'hu-HU'))).toBe('1 234,')
    expect(displayInput('', 'uk-UA')).toBe('0')
    expect(displayInput('0.', 'en-GB')).toBe('0.')
  })

  it('знає розділювачі мови', () => {
    expect(numberSeparators('en-GB')).toEqual({ group: ',', decimal: '.' })
    expect(numberSeparators('uk-UA').decimal).toBe(',')
  })
})

describe('сума для поля введення', () => {
  it('без груп розрядів, з комою мови й мінусом', () => {
    expect(amountToText(250000, 0, 'uk-UA')).toBe('250000')
    expect(amountToText(-150050, 2, 'uk-UA')).toBe('-1500,5')
    expect(amountToText(123456, 2, 'en-GB')).toBe('1234.56')
    expect(amountToText(0, 2, 'hu-HU')).toBe('')
  })

  it('те, що показано в полі, розбирається назад у ту саму суму', () => {
    for (const locale of ['uk-UA', 'en-GB', 'hu-HU']) {
      for (const [minor, decimals] of [[250000, 0], [-1, 2], [999999999, 0], [-123456789, 2], [5, 2]] as const) {
        expect(parseSignedAmount(amountToText(minor, decimals, locale), decimals)).toBe(minor)
      }
    }
  })
})
