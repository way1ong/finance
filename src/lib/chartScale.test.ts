import { describe, expect, it } from 'vitest'
import { assignSlots, niceScale } from './chartScale'

describe('поділки осі', () => {
  it('круглі числа, що охоплюють дані', () => {
    expect(niceScale(0, 877_040)).toEqual({ min: 0, max: 1_000_000, step: 250_000, ticks: [0, 250_000, 500_000, 750_000, 1_000_000] })
    expect(niceScale(0, 1_164_390).ticks).toEqual([0, 500_000, 1_000_000, 1_500_000])
    expect(niceScale(0, 100).ticks).toEqual([0, 25, 50, 75, 100])
    expect(niceScale(0, 130).ticks).toEqual([0, 50, 100, 150])
    expect(niceScale(0, 7).ticks).toEqual([0, 2, 4, 6, 8])
  })

  it('від’ємні значення: нуль лишається поділкою', () => {
    const scale = niceScale(-56_090, 435_604)
    expect(scale.ticks).toEqual([-200_000, 0, 200_000, 400_000, 600_000])
    expect(niceScale(-300, -20).ticks).toEqual([-300, -200, -100, 0])
  })

  it('частки: крок дробовий, без хвостів від ділення', () => {
    expect(niceScale(0, 1).ticks).toEqual([0, 0.25, 0.5, 0.75, 1])
    expect(niceScale(0, 0.67).ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8])
    expect(niceScale(0, 0.031).ticks).toEqual([0, 0.01, 0.02, 0.03, 0.04])
  })

  it('вісь не починається з нуля, якщо дані далеко від нього', () => {
    expect(niceScale(4_087_527, 4_328_234).ticks).toEqual([4_000_000, 4_100_000, 4_200_000, 4_300_000, 4_400_000])
  })

  it('однакові межі розсуваються', () => {
    expect(niceScale(500, 500).ticks).toEqual([0, 200, 400, 600])
    expect(niceScale(-500, -500).ticks).toEqual([-600, -400, -200, 0])
  })

  it('без даних на осі лишається сам нуль', () => {
    expect(niceScale(0, 0)).toEqual({ min: 0, max: 1, step: 1, ticks: [0] })
    expect(niceScale(Number.NaN, 5).ticks).toEqual([0])
    expect(niceScale(Infinity, -Infinity).ticks).toEqual([0])
  })

  it('поділок не більше, ніж просили', () => {
    for (const [min, max] of [[0, 999], [0, 1001], [-37, 512], [0.02, 0.98], [123_456, 987_654]] as const) {
      for (const count of [2, 3, 4, 5]) {
        const scale = niceScale(min, max, count)
        expect(scale.ticks.length, `${min}…${max} / ${count}`).toBeLessThanOrEqual(count + 1)
        expect(scale.min).toBeLessThanOrEqual(min)
        expect(scale.max).toBeGreaterThanOrEqual(max)
      }
    }
  })
})

describe('кольори рядів', () => {
  it('ряд отримує колір за своїм сталим місцем', () => {
    const slots = assignSlots([
      { key: 'food', rank: 1 },
      { key: 'housing', rank: 0 },
      { key: 'car', rank: 3 },
    ])
    expect([...slots]).toEqual([['housing', 0], ['food', 1], ['car', 3]])
  })

  it('фільтр не перефарбовує тих, хто лишився', () => {
    const all = assignSlots([{ key: 'housing', rank: 0 }, { key: 'food', rank: 1 }, { key: 'car', rank: 3 }])
    const filtered = assignSlots([{ key: 'food', rank: 1 }, { key: 'car', rank: 3 }])
    expect(filtered.get('food')).toBe(all.get('food'))
    expect(filtered.get('car')).toBe(all.get('car'))
  })

  it('ряд поза палітрою бере перший вільний колір', () => {
    const slots = assignSlots([
      { key: 'food', rank: 1 },
      { key: 'pets', rank: 8 },
      { key: 'health', rank: 10 },
    ])
    expect(slots.get('food')).toBe(1)
    expect(slots.get('pets')).toBe(0)
    expect(slots.get('health')).toBe(2)
  })

  it('коли кольори скінчилися, ряд лишається без кольору', () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, rank: i }))
    const slots = assignSlots(items)
    expect(slots.get('k7')).toBe(7)
    expect(slots.get('k8')).toBe(-1)
    expect(slots.get('k9')).toBe(-1)
    expect(new Set([...slots.values()].filter((slot) => slot >= 0)).size).toBe(8)
  })

  it('однакове місце не дає однакового кольору', () => {
    const slots = assignSlots([{ key: 'a', rank: 2 }, { key: 'b', rank: 2 }])
    expect(slots.get('a')).toBe(2)
    expect(slots.get('b')).toBe(0)
  })
})
