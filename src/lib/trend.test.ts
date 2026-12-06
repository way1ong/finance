import { describe, expect, it } from 'vitest'
import { formatPercent } from './percent'
import { linearTrend, mean, movingAverage, TREND_MIN_MONTHS } from './trend'

describe('лінія тренду', () => {
  it('приклад зі специфікації: 100, 110, 120, 130 дають +10 на місяць, тобто +8,7% від середнього 115', () => {
    const trend = linearTrend([100, 110, 120, 130])!
    expect(trend.slope).toBeCloseTo(10, 10)
    expect(trend.mean).toBeCloseTo(115, 10)
    expect(trend.intercept).toBeCloseTo(100, 10)
    expect(trend.slopeShare).toBeCloseTo(10 / 115, 10)
    expect(formatPercent(trend.slopeShare, 'uk', 'always')).toBe('+8,7%')
    expect(trend.line.map((value) => Math.round(value))).toEqual([100, 110, 120, 130])
  })

  it('із двома повними місяцями лінії немає, з трьома — є', () => {
    expect(TREND_MIN_MONTHS).toBe(3)
    expect(linearTrend([])).toBeNull()
    expect(linearTrend([100])).toBeNull()
    expect(linearTrend([100, 200])).toBeNull()
    expect(linearTrend([100, 200, 300])).not.toBeNull()
  })

  it('збігається з ручним розрахунком для нерівних сум', () => {
    // x̄ = 2, ȳ = 30; Σ(x − x̄)(y − ȳ) = (−2)(−10) + (−1)(5) + 0 + (1)(−20) + (2)(25) = 45; Σ(x − x̄)² = 10.
    const trend = linearTrend([20, 35, 30, 10, 55])!
    expect(trend.slope).toBeCloseTo(4.5, 10)
    expect(trend.intercept).toBeCloseTo(21, 10)
    expect(trend.mean).toBeCloseTo(30, 10)
    expect(trend.slopeShare).toBeCloseTo(0.15, 10)
    expect(trend.line[4]).toBeCloseTo(39, 10)
  })

  it('спадний ряд має від’ємний нахил, рівний — нульовий', () => {
    expect(linearTrend([300, 200, 100])!.slope).toBeCloseTo(-100, 10)
    const flat = linearTrend([50, 50, 50, 50])!
    expect(flat.slope).toBe(0)
    expect(flat.slopeShare).toBe(0)
    expect(flat.line).toEqual([50, 50, 50, 50])
  })

  it('нульове середнє не дає відсотка, а від’ємне не перевертає знак', () => {
    const zero = linearTrend([-10, 0, 10])!
    expect(zero.slope).toBeCloseTo(10, 10)
    expect(zero.slopeShare).toBeNull()
    expect(formatPercent(zero.slopeShare, 'uk')).toBe('—')
    // Чистий потік −300, −200, −100: щомісяця кращає на 100, тобто на +50% від середнього −200.
    const negative = linearTrend([-300, -200, -100])!
    expect(negative.slope).toBeCloseTo(100, 10)
    expect(negative.slopeShare).toBeCloseTo(0.5, 10)
  })
})

describe('ковзне середнє', () => {
  it('це середнє цього місяця й двох попередніх; для перших двох — середнє наявних', () => {
    expect(movingAverage([90, 120, 150, 60, 30])).toEqual([90, 105, 120, 110, 80])
  })

  it('порожній ряд лишається порожнім', () => {
    expect(movingAverage([])).toEqual([])
  })

  it('вікно можна змінити', () => {
    expect(movingAverage([10, 20, 30, 40], 2)).toEqual([10, 15, 25, 35])
  })
})

describe('середнє', () => {
  it('порожній список не має середнього', () => {
    expect(mean([])).toBeNull()
    expect(mean([10, 20, 60])).toBe(30)
  })
})
