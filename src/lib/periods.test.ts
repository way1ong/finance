import { describe, expect, it } from 'vitest'
import { FIRST_MONTH } from './month'
import { dataStart, fullMonths, monthsFrom } from './periods'
import { tx } from './testkit'

const first = [{ fromMonth: FIRST_MONTH, day: 1 }]
const tenth = [{ fromMonth: FIRST_MONTH, day: 10 }]

describe('повні місяці', () => {
  it('дані починаються з дати початку обліку, а без неї — з найпершого запису', () => {
    const list = [tx({ date: '2026-10-20' }), tx({ date: '2026-09-03' }), tx({ date: '2026-08-01', deleted: true })]
    expect(dataStart({ openingDate: '2026-10-01' }, list)).toBe('2026-10-01')
    expect(dataStart({ openingDate: null }, list)).toBe('2026-09-03')
    expect(dataStart({ openingDate: null }, [])).toBeNull()
  })

  it('місяць повний, коли він почався не раніше за дані й уже закінчився', () => {
    expect(fullMonths('2026-09-01', '2026-12-05', first)).toEqual(['2026-09', '2026-10', '2026-11'])
    // Облік почали посеред вересня: вересень неповний.
    expect(fullMonths('2026-09-03', '2026-12-05', first)).toEqual(['2026-10', '2026-11'])
    expect(fullMonths('2026-11-15', '2026-12-05', first)).toEqual([])
    expect(fullMonths('2026-12-01', '2026-12-05', first)).toEqual([])
    expect(fullMonths(null, '2026-12-05', first)).toEqual([])
  })

  it('останній день місяця ще не робить його повним', () => {
    expect(fullMonths('2026-10-01', '2026-11-30', first)).toEqual(['2026-10'])
    expect(fullMonths('2026-10-01', '2026-12-01', first)).toEqual(['2026-10', '2026-11'])
  })

  it('рахує бюджетні місяці, а не календарні', () => {
    // Місяць із 10-го: 5 грудня — ще бюджетний листопад.
    expect(fullMonths('2026-09-10', '2026-12-05', tenth)).toEqual(['2026-09', '2026-10'])
    expect(fullMonths('2026-09-01', '2026-12-05', tenth)).toEqual(['2026-09', '2026-10'])
    expect(fullMonths('2026-09-11', '2026-12-10', tenth)).toEqual(['2026-10', '2026-11'])
  })

  it('місяці підряд', () => {
    expect(monthsFrom('2026-11', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
    expect(monthsFrom('2026-11', 0)).toEqual([])
  })
})
