import { describe, expect, it } from 'vitest'
import { OTHER_KEY, SHARED_KEY, UNRECORDED_KEY } from './analysis'
import { DEFAULT_STATE, analysisQuery, breakdownsFor, drillInto, parseAnalysisState, type AnalysisState } from './analysisState'

const state = (patch: Partial<AnalysisState> = {}): AnalysisState => ({ ...DEFAULT_STATE, ...patch })

describe('стан вкладки «Аналіз» в адресі', () => {
  it('без параметрів — витрати за типами за шість місяців, у валюті, з лінією тренду', () => {
    expect(parseAnalysisState({})).toEqual(DEFAULT_STATE)
    expect(DEFAULT_STATE).toMatchObject({ measure: 'expense', period: 6, breakdown: 'category', unit: 'money', trend: true, average: false })
  })

  it('типовий стан не лишає в адресі жодного параметра', () => {
    expect(Object.values(analysisQuery(DEFAULT_STATE)).filter((value) => value !== undefined)).toEqual([])
  })

  it('стан переживає запис в адресу й читання з неї', () => {
    const samples: AnalysisState[] = [
      state({ measure: 'income', period: 12, breakdown: 'member', unit: 'percent', form: 'lines', month: '2026-11', window: 6 }),
      state({ scope: { by: 'category', key: 'preset.expense.food' }, breakdown: 'category', trend: false, average: true, unrecorded: false }),
      state({ scope: { by: 'member', key: SHARED_KEY }, breakdown: 'rhythm', period: 'all' }),
      state({ measure: 'net', breakdown: 'total', unit: 'percent', period: 3 }),
      state({ measure: 'balance', breakdown: 'total' }),
    ]
    for (const sample of samples) {
      const query = Object.fromEntries(Object.entries(analysisQuery(sample)).filter(([, value]) => value !== undefined)) as Record<string, string>
      expect(parseAnalysisState(query)).toEqual(sample)
    }
  })

  it('незрозумілі значення стають типовими', () => {
    expect(parseAnalysisState({ m: 'debt', p: '7', by: 'colour', u: 'kg', f: 'pie', mo: '2026-13', w: '4', s: 'planet:mars' })).toEqual(DEFAULT_STATE)
    expect(parseAnalysisState({ s: 'category:' }).scope).toBeNull()
    expect(parseAnalysisState({ s: ':x' }).scope).toBeNull()
  })

  it('ключ вибраного може містити двокрапку', () => {
    expect(parseAnalysisState({ s: 'category:a:b' }).scope).toEqual({ by: 'category', key: 'a:b' })
  })

  it('чистий потік і залишок не мають ні розрізів, ні вибраного', () => {
    for (const m of ['net', 'balance']) {
      const parsed = parseAnalysisState({ m, by: 'member', s: 'member:x', f: 'lines' })
      expect(parsed.breakdown).toBe('total')
      expect(parsed.scope).toBeNull()
      expect(analysisQuery(parsed)).toMatchObject({ by: undefined, s: undefined, f: undefined })
    }
  })

  it('вибраного персонажа не можна ще раз ділити за персонажами, а тип можна — на підтипи', () => {
    expect(parseAnalysisState({ s: 'member:x', by: 'member' }).breakdown).toBe('total')
    expect(parseAnalysisState({ s: 'category:x', by: 'category' }).breakdown).toBe('category')
    expect(breakdownsFor(null)).toEqual(['total', 'category', 'rhythm', 'member', 'author'])
    expect(breakdownsFor({ by: 'member', key: 'x' })).toEqual(['total', 'category', 'rhythm', 'author'])
    expect(breakdownsFor({ by: 'category', key: 'x' })).toEqual(['total', 'category', 'rhythm', 'member', 'author'])
  })
})

describe('дотик до рядка таблиці', () => {
  it('тип відкриває свої підтипи', () => {
    expect(drillInto(state(), 'food')).toMatchObject({ scope: { by: 'category', key: 'food' }, breakdown: 'category' })
  })

  it('ритм, персонаж і автор відкривають свої типи', () => {
    expect(drillInto(state({ breakdown: 'rhythm' }), 'fixed')).toMatchObject({ scope: { by: 'rhythm', key: 'fixed' }, breakdown: 'category' })
    expect(drillInto(state({ breakdown: 'member' }), SHARED_KEY)).toMatchObject({ scope: { by: 'member', key: SHARED_KEY }, breakdown: 'category' })
    expect(drillInto(state({ breakdown: 'author' }), 'adam')).toMatchObject({ scope: { by: 'author', key: 'adam' }, breakdown: 'category' })
  })

  it('решта стану лишається', () => {
    const next = drillInto(state({ period: 12, unit: 'percent', month: '2026-10', average: true }), 'food')
    expect(next).toMatchObject({ period: 12, unit: 'percent', month: '2026-10', average: true })
  })

  it('підтип усередині типу відкривається, а сам тип удруге — ні', () => {
    const inside = state({ scope: { by: 'category', key: 'food' } })
    expect(drillInto(inside, 'food.cafe')).toMatchObject({ scope: { by: 'category', key: 'food.cafe' } })
    expect(drillInto(inside, 'food')).toBeNull()
  })

  it('усередині персонажа, ритму чи автора рядки нікуди не ведуть: вибране буває лише одне', () => {
    expect(drillInto(state({ scope: { by: 'member', key: 'adam' } }), 'food')).toBeNull()
    expect(drillInto(state({ scope: { by: 'rhythm', key: 'fixed' } }), 'food')).toBeNull()
    expect(drillInto(state({ scope: { by: 'category', key: 'food' }, breakdown: 'member' }), 'adam')).toBeNull()
  })

  it('службові ряди й показники без розрізів нікуди не ведуть', () => {
    expect(drillInto(state(), UNRECORDED_KEY)).toBeNull()
    expect(drillInto(state(), OTHER_KEY)).toBeNull()
    expect(drillInto(state({ breakdown: 'total' }), 'total')).toBeNull()
    expect(drillInto(state({ measure: 'net', breakdown: 'total' }), 'total')).toBeNull()
  })
})
