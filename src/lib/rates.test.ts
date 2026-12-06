import { describe, expect, it } from 'vitest'
import type { Rate } from './model'
import { rateHistory, rateOn, toBaseAmount } from './rates'

let n = 0
const rate = (currency: string, fromDate: string, value: string, extra: Partial<Rate> = {}): Rate => ({
  id: `r${++n}`,
  rev: 'r',
  baseRev: null,
  createdAt: `2026-01-01T00:00:${String(n).padStart(2, '0')}Z`,
  updatedAt: '',
  createdBy: null,
  updatedBy: null,
  deleted: false,
  currency,
  fromDate,
  rate: value,
  ...extra,
})

const rates = [
  rate('EUR', '2026-06-01', '395'),
  rate('EUR', '2026-01-01', '380'),
  rate('EUR', '2026-10-15', '402.5'),
  rate('UAH', '2026-03-01', '8.2'),
  rate('EUR', '2026-08-01', '999', { deleted: true }),
]

describe('rateOn', () => {
  it('бере курс, чинний на дату', () => {
    expect(rateOn(rates, 'EUR', '2026-01-01')?.rate).toBe('380')
    expect(rateOn(rates, 'EUR', '2026-05-31')?.rate).toBe('380')
    expect(rateOn(rates, 'EUR', '2026-06-01')?.rate).toBe('395')
    expect(rateOn(rates, 'EUR', '2026-12-05')?.rate).toBe('402.5')
  })

  it('видалений курс не враховується', () => {
    expect(rateOn(rates, 'EUR', '2026-09-01')?.rate).toBe('395')
  })

  it('дата до першого курсу бере перший', () => {
    expect(rateOn(rates, 'EUR', '2025-06-01')?.rate).toBe('380')
    expect(rateOn(rates, 'UAH', '2026-01-01')?.rate).toBe('8.2')
  })

  it('без курсів повертає null', () => {
    expect(rateOn(rates, 'USD', '2026-06-01')).toBeNull()
    expect(rateOn([], 'EUR', '2026-06-01')).toBeNull()
  })

  it('з двох курсів на одну дату діє внесений пізніше', () => {
    const two = [rate('PLN', '2026-05-01', '90'), rate('PLN', '2026-05-01', '92')]
    expect(rateOn(two, 'PLN', '2026-05-02')?.rate).toBe('92')
    expect(rateOn([...two].reverse(), 'PLN', '2026-05-02')?.rate).toBe('92')
  })
})

describe('toBaseAmount', () => {
  it('базова валюта лишається як є', () => {
    expect(toBaseAmount(12500, 'HUF', '2026-12-05', 'HUF', rates)).toEqual({ baseAmount: 12500, rate: null })
  })

  it('інша валюта перераховується за курсом на дату запису', () => {
    expect(toBaseAmount(2500, 'EUR', '2026-03-10', 'HUF', rates)).toEqual({ baseAmount: 9500, rate: '380' })
    expect(toBaseAmount(2500, 'EUR', '2026-12-05', 'HUF', rates)).toEqual({ baseAmount: 10063, rate: '402.5' })
  })

  it('без курсу суму порахувати не можна', () => {
    expect(toBaseAmount(2500, 'USD', '2026-12-05', 'HUF', rates)).toBeNull()
  })
})

describe('rateHistory', () => {
  it('найновіші зверху, без видалених і чужих валют', () => {
    expect(rateHistory(rates, 'EUR').map((r) => r.rate)).toEqual(['402.5', '395', '380'])
  })
})
