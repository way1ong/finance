import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '../lib/language'
import { DICTIONARIES, format, translate } from './dictionaries'
import { uk } from './uk'

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('словники', () => {
  const keys = Object.keys(uk).sort()

  for (const lang of LANGUAGES) {
    it(`${lang}: ті самі ключі, ті самі підстановки, без порожніх текстів`, () => {
      const dict = DICTIONARIES[lang]
      expect(Object.keys(dict).sort()).toEqual(keys)
      for (const key of keys) {
        const text = dict[key as keyof typeof uk]
        expect(text.trim().length, key).toBeGreaterThan(0)
        expect(placeholders(text), key).toEqual(placeholders(uk[key as keyof typeof uk]))
      }
    })
  }

  it('назви мов однакові в усіх словниках', () => {
    for (const lang of LANGUAGES) {
      expect(DICTIONARIES[lang]['lang.uk']).toBe('Українська')
      expect(DICTIONARIES[lang]['lang.en']).toBe('English')
      expect(DICTIONARIES[lang]['lang.hu']).toBe('Magyar')
    }
  })
})

describe('format', () => {
  it('підставляє значення', () => {
    expect(format('Етап {n}', { n: 1 })).toBe('Етап 1')
    expect(translate('hu', 'common.stage', { n: 2 })).toBe('2. szakasz')
  })

  it('лишає невідому підстановку видимою', () => {
    expect(format('{a} і {b}', { a: 'x' })).toBe('x і {b}')
    expect(format('без підстановок')).toBe('без підстановок')
  })
})
