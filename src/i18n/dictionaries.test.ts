import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '../lib/language'
import { DICTIONARIES, format, isMessageKey, translate, translatePlural } from './dictionaries'
import { presetKeys } from '../lib/categories'
import { WALLPAPER_PRESETS } from '../lib/wallpaper'
import { MEMBER_KINDS, RHYTHMS } from '../lib/model'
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
    expect(translate('hu', 'more.built', { date: '2026. 12. 06.' })).toBe('Készült: 2026. 12. 06.')
  })

  it('лишає невідому підстановку видимою', () => {
    expect(format('{a} і {b}', { a: 'x' })).toBe('x і {b}')
    expect(format('без підстановок')).toBe('без підстановок')
  })
})

describe('множина', () => {
  it('українська: один, кілька, багато', () => {
    expect(translatePlural('uk', 'records.count', 1)).toBe('1 запис')
    expect(translatePlural('uk', 'records.count', 3)).toBe('3 записи')
    expect(translatePlural('uk', 'records.count', 5)).toBe('5 записів')
    expect(translatePlural('uk', 'records.count', 11)).toBe('11 записів')
    expect(translatePlural('uk', 'records.count', 21)).toBe('21 запис')
    expect(translatePlural('uk', 'records.count', 0)).toBe('0 записів')
  })

  it('англійська й угорська', () => {
    expect(translatePlural('en', 'records.count', 1)).toBe('1 record')
    expect(translatePlural('en', 'records.count', 2)).toBe('2 records')
    expect(translatePlural('hu', 'records.count', 1)).toBe('1 tétel')
    expect(translatePlural('hu', 'records.count', 7)).toBe('7 tétel')
  })
})

describe('тексти для моделі даних', () => {
  it('кожен початковий тип має назву в усіх мовах', () => {
    for (const key of presetKeys()) expect(isMessageKey(`category.${key}`), key).toBe(true)
  })

  it('кожен ритм і вид персонажа має назву', () => {
    for (const rhythm of RHYTHMS) {
      expect(isMessageKey(`rhythm.${rhythm}`)).toBe(true)
      expect(isMessageKey(`rhythmShort.${rhythm}`)).toBe(true)
    }
    for (const kind of MEMBER_KINDS) expect(isMessageKey(`memberKind.${kind}`)).toBe(true)
  })

  it('немає зайвих назв початкових типів', () => {
    const keys = new Set(presetKeys().map((k) => `category.${k}`))
    for (const key of Object.keys(uk)) if (key.startsWith('category.')) expect(keys.has(key), key).toBe(true)
  })

  it('кожні вбудовані обої мають назву, і зайвих назв немає', () => {
    const keys = new Set(WALLPAPER_PRESETS.map((p) => `wallpaper.preset.${p.id}`))
    for (const key of keys) expect(isMessageKey(key), key).toBe(true)
    for (const key of Object.keys(uk)) if (key.startsWith('wallpaper.preset.')) expect(keys.has(key), key).toBe(true)
  })
})
