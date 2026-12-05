import { describe, expect, it } from 'vitest'
import { parseHash, withQuery } from './router'

describe('parseHash', () => {
  it('розбирає вкладку й решту шляху', () => {
    expect(parseHash('#/more/wallpaper')).toEqual({ tab: 'more', rest: ['wallpaper'], query: {} })
    expect(parseHash('#/plan')).toEqual({ tab: 'plan', rest: [], query: {} })
  })

  it('невідома або порожня адреса веде на Огляд', () => {
    expect(parseHash('')).toEqual({ tab: 'overview', rest: [], query: {} })
    expect(parseHash('#/nope/x')).toEqual({ tab: 'overview', rest: [], query: {} })
  })

  it('розбирає параметри після «?»', () => {
    expect(parseHash('#/records/new?kind=income&date=2026-12-05')).toEqual({
      tab: 'records',
      rest: ['new'],
      query: { kind: 'income', date: '2026-12-05' },
    })
    expect(parseHash('#/records?member=')).toEqual({ tab: 'records', rest: [], query: { member: '' } })
  })

  it('декодує частини шляху й не падає на зіпсованих', () => {
    expect(parseHash('#/more/types/preset.expense.food').rest).toEqual(['types', 'preset.expense.food'])
    expect(parseHash('#/more/a%20b').rest).toEqual(['a b'])
    expect(parseHash('#/more/%E0%A4%A').rest).toEqual(['%E0%A4%A'])
  })
})

describe('withQuery', () => {
  it('додає лише заповнені параметри', () => {
    expect(withQuery('records', { member: 'x', kind: undefined, text: '' })).toBe('records?member=x')
    expect(withQuery('records', {})).toBe('records')
    expect(withQuery('records/new', { kind: 'income', date: '2026-12-05' })).toBe('records/new?kind=income&date=2026-12-05')
  })

  it('туди й назад', () => {
    const route = parseHash(`#/${withQuery('records', { text: 'кава & чай', member: 'shared' })}`)
    expect(route.query).toEqual({ text: 'кава & чай', member: 'shared' })
  })
})
