import { describe, expect, it } from 'vitest'
import { parseHash } from './router'

describe('parseHash', () => {
  it('розбирає вкладку й решту шляху', () => {
    expect(parseHash('#/more/wallpaper')).toEqual({ tab: 'more', rest: ['wallpaper'] })
    expect(parseHash('#/plan')).toEqual({ tab: 'plan', rest: [] })
  })

  it('невідома або порожня адреса веде на Огляд', () => {
    expect(parseHash('')).toEqual({ tab: 'overview', rest: [] })
    expect(parseHash('#/nope/x')).toEqual({ tab: 'overview', rest: [] })
  })
})
