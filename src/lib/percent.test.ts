import { describe, expect, it } from 'vitest'
import { change, formatPercent, formatPoints, ratio } from './percent'

const plain = (s: string) => s.replace(/[  ]/g, ' ')

describe('ratio і change', () => {
  it('рахує частку', () => {
    expect(ratio(25, 100)).toBe(0.25)
    expect(ratio(0, 100)).toBe(0)
  })

  it('нульовий знаменник або відсутні дані дають null', () => {
    expect(ratio(5, 0)).toBeNull()
    expect(ratio(null, 10)).toBeNull()
    expect(ratio(10, undefined)).toBeNull()
    expect(ratio(Number.NaN, 10)).toBeNull()
  })

  it('рахує зміну до попереднього значення', () => {
    expect(change(120, 100)).toBeCloseTo(0.2)
    expect(change(80, 100)).toBeCloseTo(-0.2)
    expect(change(50, 0)).toBeNull()
    expect(change(null, 100)).toBeNull()
  })
})

describe('formatPoints', () => {
  it('відсоткові пункти зі знаком і одним знаком після коми', () => {
    expect(plain(formatPoints(0.004, 'uk-UA'))).toBe('+0,4')
    expect(plain(formatPoints(0.1234, 'en-GB'))).toBe('+12.3')
    expect(formatPoints(-0.0125, 'en-GB')).toMatch(/^[-−]1\.3$/)
  })

  it('нуль без знака, а без даних — риска', () => {
    expect(plain(formatPoints(0, 'uk-UA'))).toBe('0,0')
    expect(formatPoints(null, 'uk-UA')).toBe('—')
    expect(formatPoints(Number.NaN, 'uk-UA')).toBe('—')
  })
})

describe('formatPercent', () => {
  it('цілий відсоток від 10%', () => {
    expect(plain(formatPercent(0.25, 'uk-UA'))).toBe('25%')
    expect(plain(formatPercent(0.1, 'uk-UA'))).toBe('10%')
    expect(plain(formatPercent(1.234, 'uk-UA'))).toBe('123%')
  })

  it('менше 10% — один знак після коми', () => {
    expect(plain(formatPercent(0.0934, 'uk-UA'))).toBe('9,3%')
    expect(plain(formatPercent(0.05, 'uk-UA'))).toBe('5%')
    expect(plain(formatPercent(0.004, 'en-GB'))).toBe('0.4%')
    expect(plain(formatPercent(-0.0349, 'en-GB'))).toBe('-3.5%')
  })

  it('9,96% округлюється до 10%, а не до «10,0%»', () => {
    expect(plain(formatPercent(0.0996, 'uk-UA'))).toBe('10%')
  })

  it('нуль і відсутні дані', () => {
    expect(plain(formatPercent(0, 'uk-UA'))).toBe('0%')
    expect(formatPercent(null, 'uk-UA')).toBe('—')
    expect(formatPercent(Number.POSITIVE_INFINITY, 'uk-UA')).toBe('—')
  })

  it('знак зміни за потреби', () => {
    expect(plain(formatPercent(0.2, 'en-GB', 'always'))).toBe('+20%')
    expect(plain(formatPercent(-0.2, 'en-GB', 'always'))).toBe('-20%')
    expect(plain(formatPercent(0, 'en-GB', 'always'))).toBe('0%')
  })
})
